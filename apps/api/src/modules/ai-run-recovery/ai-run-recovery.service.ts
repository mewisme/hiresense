import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiInferenceService } from '../../infrastructure/ai/ai-inference.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { MetricsService } from '../../infrastructure/metrics/metrics.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { ResumeParsingService } from '../resume-parsing/resume-parsing.service';
import {
  AI_RECOVERY_RUN_TYPES,
  AI_RUN_RETRY_TYPES,
  AiRecoveryRunType,
  retryDelayMs,
} from './ai-run-recovery.constants';
import { AiRunRecoveryRepository } from './ai-run-recovery.repository';
import { AiRunRealtimeNotifier } from './ai-run-realtime.notifier';

interface RecoveryConfig {
  enabled: boolean;
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  batchSize: number;
  failedWindowHours: number;
  missingWindowHours: number;
}

const STALE_TYPES = [
  'RESUME_PARSE',
  'JOB_INTELLIGENCE',
  'APPLICATION_MATCH',
  'CANDIDATE_RECOMMENDATION',
  'CV_JOB_ASSESSMENT',
] as const;

const NOTIFICATION_SOURCE = {
  RESUME_PARSE: 'RESUME_PARSE',
  JOB_INTELLIGENCE: 'JOB_INTELLIGENCE',
  APPLICATION_MATCH: 'APPLICATION_MATCH',
  CANDIDATE_RECOMMENDATION: 'RECOMMENDATION',
} as const;

const UNPARSED_MIN_AGE_MS = 120_000;
const AI_READY_TIMEOUT_MS = 3_000;
const HOUR_MS = 3_600_000;
const IDLE_ROW_RETENTION_MS = 30 * 24 * HOUR_MS;
const MAX_STALE_ROUNDS = 20;

@Injectable()
export class AiRunRecoveryService {
  private readonly logger = new Logger(AiRunRecoveryService.name);
  private readonly recovery: RecoveryConfig;
  private lastPruneAt = 0;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly repository: AiRunRecoveryRepository,
    private readonly aiClient: AiInferenceService,
    private readonly resumeParsing: ResumeParsingService,
    private readonly notifications: NotificationPublisher,
    private readonly metrics: MetricsService,
    private readonly realtimeRuns: AiRunRealtimeNotifier,
    private readonly realtime: DomainRealtimePublisher,
  ) {
    this.recovery = config.getOrThrow<RecoveryConfig>('queue.recovery');
  }

  /**
   * Handles PROCESSING runs that went stale. Under the row lock a run either
   * spends one recovery attempt and returns to PENDING in the same
   * transaction (so an attempt always buys a restart), or fails for good once
   * it exceeds the cap. The reconciler's bulk reset only sweeps what this
   * pass did not cover (recovery disabled, scan failure).
   */
  async recoverStale(
    cutoff: Date,
  ): Promise<{ exhausted: number; reset: number }> {
    const result = { exhausted: 0, reset: 0 };
    if (!this.recovery.enabled) return result;
    const { maxAttempts, batchSize } = this.recovery;
    for (const type of STALE_TYPES) {
      let exhausted = 0;
      let reset = 0;
      for (let round = 0; round < MAX_STALE_ROUNDS; round += 1) {
        const ids = await this.repository.findStaleProcessing(
          type,
          cutoff,
          batchSize,
        );
        for (const id of ids) {
          const outcome = await this.prisma.$transaction(
            async (
              tx,
            ): Promise<{ publicId: string; exhausted: boolean } | null> => {
              // Re-checked under the row lock: a run that heartbeated after
              // the scan costs no attempt and writes nothing.
              if (!(await this.repository.lockStale(type, id, cutoff, tx)))
                return null;
              const attemptsAfter =
                (await this.repository.getAttempts(type, id, tx)) + 1;
              await this.repository.recordAttempt(
                type,
                id,
                {
                  errorCode: 'AI_RUN_STALE',
                  attemptsAfter,
                  nextAttemptAt: null,
                },
                tx,
              );
              if (attemptsAfter <= maxAttempts) {
                const resetId = await this.repository.resetStaleToPending(
                  type,
                  id,
                  cutoff,
                  tx,
                );
                return resetId ? { publicId: resetId, exhausted: false } : null;
              }
              const publicId = await this.repository.markStaleExhausted(
                type,
                id,
                `AI run exceeded ${maxAttempts} automatic recovery attempts`,
                cutoff,
                tx,
              );
              if (!publicId) return null;
              await this.repository.markGaveUp(type, id, 'STALE_EXHAUSTED', tx);
              // Private preview runs have no PROCESSING_FAILED notification.
              if (type !== 'CV_JOB_ASSESSMENT') {
                const sourceType = NOTIFICATION_SOURCE[type];
                await this.notifications.recordEvent(
                  {
                    eventKey: `processing-failed/${sourceType}/${publicId}`,
                    type: 'PROCESSING_FAILED',
                    payload: {
                      sourceType,
                      runPublicId: publicId,
                      errorCode: 'AI_RUN_STALE',
                    },
                  },
                  tx,
                );
              }
              return { publicId, exhausted: true };
            },
          );
          if (!outcome) continue;
          await this.realtimeRuns.runChanged(type, outcome.publicId);
          if (outcome.exhausted) {
            exhausted += 1;
            await this.realtime.adminChanged('notification-operations');
          } else reset += 1;
        }
        // Handled rows leave PROCESSING; a short batch means nothing is left.
        if (ids.length < batchSize) break;
      }
      this.metrics.observeRunRecovery(type, 'stale_exhausted', exhausted);
      this.metrics.observeRunRecovery(type, 'stale_reset', reset);
      result.exhausted += exhausted;
      result.reset += reset;
    }
    return result;
  }

  /** Re-queues FAILED transient runs in place with exponential backoff. */
  async requeueDueFailed(): Promise<{ requeued: number; gaveUp: number }> {
    const result = { requeued: 0, gaveUp: 0 };
    if (!this.recovery.enabled) return result;
    const now = new Date();
    const windowStart = new Date(
      now.getTime() - this.recovery.failedWindowHours * HOUR_MS,
    );
    const { maxAttempts, baseDelayMs, maxDelayMs, batchSize } = this.recovery;
    let available: boolean | undefined;
    for (const type of AI_RUN_RETRY_TYPES) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const rows = await this.repository.findDueFailed(
          type,
          { now, baseDelayMs, maxAttempts, windowStart, limit: batchSize },
          tx,
        );
        if (rows.length === 0) return null;
        available ??= await this.aiAvailable();
        if (!available) return 'unavailable' as const;
        let requeued = 0;
        let gaveUp = 0;
        const requeuedIds: string[] = [];
        for (const row of rows) {
          if (row.exhausted) {
            await this.repository.markGaveUp(type, row.id, 'MAX_ATTEMPTS', tx);
            gaveUp += 1;
            continue;
          }
          const attemptsAfter = row.attempts + 1;
          await this.repository.recordAttempt(
            type,
            row.id,
            {
              errorCode: row.errorCode,
              attemptsAfter,
              nextAttemptAt: new Date(
                now.getTime() +
                  retryDelayMs(attemptsAfter, baseDelayMs, maxDelayMs),
              ),
            },
            tx,
          );
          if (await this.repository.requeueFailed(type, row.id, tx)) {
            requeued += 1;
            requeuedIds.push(row.publicId);
          }
        }
        return { requeued, gaveUp, requeuedIds };
      });
      if (outcome === null) continue;
      if (outcome === 'unavailable') {
        this.metrics.observeRunRecovery(type, 'skipped_ai_unavailable');
        continue;
      }
      this.metrics.observeRunRecovery(
        type,
        'failed_requeued',
        outcome.requeued,
      );
      this.metrics.observeRunRecovery(type, 'gave_up', outcome.gaveUp);
      result.requeued += outcome.requeued;
      result.gaveUp += outcome.gaveUp;
      for (const runId of outcome.requeuedIds)
        await this.realtimeRuns.runChanged(type, runId);
      if (outcome.gaveUp > 0) await this.realtime.adminChanged('ai-runs');
    }
    return result;
  }

  /** Requests a parse run for resume versions that never got one. */
  async enqueueUnparsedResumes(): Promise<number> {
    if (!this.recovery.enabled) return 0;
    const now = new Date();
    const { maxAttempts, baseDelayMs, maxDelayMs, batchSize } = this.recovery;
    const rows = await this.repository.findUnparsedResumeVersions({
      now,
      baseDelayMs,
      maxAttempts,
      windowStart: new Date(
        now.getTime() - this.recovery.missingWindowHours * HOUR_MS,
      ),
      minAgeMs: UNPARSED_MIN_AGE_MS,
      limit: batchSize,
    });
    if (rows.length === 0) return 0;
    if (!(await this.aiAvailable())) {
      this.metrics.observeRunRecovery(
        'RESUME_VERSION_UNPARSED',
        'skipped_ai_unavailable',
      );
      return 0;
    }
    let requested = 0;
    for (const row of rows) {
      const attemptsAfter = row.attempts + 1;
      try {
        await this.resumeParsing.requestAnalysisForResumeVersion(row.id);
        await this.repository.recordAttempt('RESUME_VERSION_UNPARSED', row.id, {
          errorCode: null,
          attemptsAfter,
          nextAttemptAt: null,
        });
        requested += 1;
      } catch (error) {
        await this.repository.recordAttempt('RESUME_VERSION_UNPARSED', row.id, {
          errorCode: error instanceof Error ? error.name : 'UNKNOWN',
          attemptsAfter,
          nextAttemptAt: new Date(
            now.getTime() +
              retryDelayMs(attemptsAfter, baseDelayMs, maxDelayMs),
          ),
        });
        if (attemptsAfter >= maxAttempts) {
          await this.repository.markGaveUp(
            'RESUME_VERSION_UNPARSED',
            row.id,
            'MAX_ATTEMPTS',
          );
        }
        this.logger.warn({
          event: 'ai_run_recovery_unparsed_failed',
          resumeVersionId: row.id.toString(),
          attempts: attemptsAfter,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    }
    this.metrics.observeRunRecovery(
      'RESUME_VERSION_UNPARSED',
      'unparsed_requested',
      requested,
    );
    return requested;
  }

  async refreshGaugesAndPrune(): Promise<void> {
    if (!this.recovery.enabled) return;
    const counts = await this.repository.countGaveUp();
    for (const type of AI_RECOVERY_RUN_TYPES as readonly AiRecoveryRunType[]) {
      this.metrics.setGaveUpRuns(type, counts[type] ?? 0);
    }
    const now = Date.now();
    if (now - this.lastPruneAt >= HOUR_MS) {
      this.lastPruneAt = now;
      await this.repository.pruneIdle(new Date(now - IDLE_ROW_RETENTION_MS));
    }
  }

  private async aiAvailable(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.aiClient.checkReady().then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), AI_READY_TIMEOUT_MS);
        }),
      ]);
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
