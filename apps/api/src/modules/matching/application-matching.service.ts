import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import {
  DomainRealtimePublisher,
  type ApplicationRealtimeResource,
} from '../../infrastructure/realtime/domain-realtime.publisher';
import { JobSkillRequirementsService } from './services/job-skill-requirements.service';
import type { ClaimedApplicationMatchRun } from './repositories/application-match-runs.repository';
import type {
  ApplicationMatchingInputs,
  CalculatedApplicationMatch,
} from './types/application-matching-execution.type';
import { RunHeartbeat } from '../../infrastructure/ai/run-heartbeat';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import {
  MATCHING_BASELINE_PIPELINE_CODE,
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_SEMANTIC_PIPELINE_CODE,
  MATCHING_PIPELINE_TYPE,
} from './constants/matching.constants';
import type { ApplicationMatchingType } from './dto/application-matching.dto';
import { ApplicationMatchRunsRepository } from './repositories/application-match-runs.repository';
import { MatchingRepository } from './repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './services/application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './services/application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './services/application-semantic-skill-matching.service';

const PIPELINE_CODE_BY_TYPE: Record<ApplicationMatchingType, string> = {
  baseline: MATCHING_BASELINE_PIPELINE_CODE,
  semantic: MATCHING_SEMANTIC_PIPELINE_CODE,
  hybrid: MATCHING_HYBRID_PIPELINE_CODE,
};

type MatchingType = ApplicationMatchingType;

export interface ApplicationMatchingTarget {
  id: bigint;
  jobVersionId: bigint;
  resumeVersionId: bigint;
}

@Injectable()
export class ApplicationMatchingService {
  constructor(
    private readonly applicationMatchRunsRepository: ApplicationMatchRunsRepository,
    private readonly matchingRepository: MatchingRepository,
    private readonly resumeParseRunsRepository: ResumeParseRunsRepository,
    private readonly applicationBaselineMatchingService: ApplicationBaselineMatchingService,
    private readonly applicationHybridMatchingService: ApplicationHybridMatchingService,
    private readonly applicationSemanticSkillMatchingService: ApplicationSemanticSkillMatchingService,
    private readonly queue: AsyncJobQueueService,
    private readonly jobSkillRequirementsService: JobSkillRequirementsService,
    private readonly config: ConfigService,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  private readonly logger = new Logger(ApplicationMatchingService.name);

  /**
   * Enqueues matching for the application's snapshot: the parse run it is
   * pinned to. A pin that succeeded with a stored profile is always used; a
   * missing, failed or profileless pin is first moved to the latest succeeded
   * run of the submitted CV (see MatchingRepository.resolveSnapshotParseRunId).
   * The caller's view of the application is never trusted for the pin.
   */
  async enqueue(
    application: ApplicationMatchingTarget,
    type: MatchingType = 'hybrid',
    options: { userInitiated?: boolean } = {},
  ) {
    const pipelineCode = PIPELINE_CODE_BY_TYPE[type];
    const pipeline =
      await this.matchingRepository.findActivePipelineByCodeAndType(
        pipelineCode,
        MATCHING_PIPELINE_TYPE,
      );
    if (!pipeline)
      throw new NotFoundException('Active matching pipeline is not configured');
    const parseRunId = await this.matchingRepository.resolveSnapshotParseRunId(
      application.id,
    );
    if (!parseRunId)
      throw new NotFoundException(
        'Application resume has no successful parse result',
      );
    const idempotencyKey = `application-match-v2:${application.id}:${application.jobVersionId}:${parseRunId}:${pipeline.id}`;
    let run = await this.applicationMatchRunsRepository.createOrReusePending({
      applicationId: application.id,
      resumeParseRunId: parseRunId,
      jobVersionId: application.jobVersionId,
      pipelineVersionId: pipeline.id,
      idempotencyKey,
    });
    if (options.userInitiated && run.status === 'FAILED') {
      // A non-transient failure is terminal for the automatic recovery, which
      // would otherwise leave the idempotency key stuck on FAILED forever. An
      // explicit retry re-queues the same row, bounded by the recovery cap.
      const requeued =
        await this.applicationMatchRunsRepository.requeueNonTransientFailed(
          run.id,
          this.config.getOrThrow<{ maxAttempts: number }>('queue.recovery')
            .maxAttempts,
        );
      if (requeued) run = requeued;
    }
    if (run.status === 'PENDING') {
      // The PENDING run is committed even if queue publication fails below.
      await this.publishApplication(application.id, 'matching');
      await this.queue.enqueueApplicationMatching(run.publicId);
    }
    return run;
  }

  /**
   * Explicit recruiter action: moves the application's snapshot to the latest
   * succeeded analysis with a stored profile and enqueues hybrid matching for
   * it (idempotent per parse run). Returns null when nothing newer exists.
   */
  async adoptLatestParseRun(application: ApplicationMatchingTarget) {
    const adopted = await this.matchingRepository.adoptLatestProfiledParseRun(
      application.id,
    );
    if (!adopted) return null;
    // The pin moved and is committed; announce it even if enqueue then fails.
    await this.publishApplication(application.id, 'resume-analysis');
    return this.enqueue(application, 'hybrid', { userInitiated: true });
  }

  /**
   * Bounded repair of `current_match_run_id` for applications whose current
   * result is missing or for another snapshot while a SUCCEEDED hybrid run for
   * the exact pinned snapshot exists. Only moves the pointer: no run is
   * rewritten, nothing is re-analysed and terminal/withdrawn applications are
   * skipped. Failures are isolated per application.
   */
  async repairCurrentMatchRuns(limit = 200): Promise<number> {
    const candidates =
      await this.matchingRepository.findApplicationsNeedingCurrentRepair(limit);
    let repaired = 0;
    for (const applicationId of candidates) {
      try {
        if (
          !(await this.applicationMatchRunsRepository.repairCurrent(
            applicationId,
          ))
        )
          continue;
        repaired += 1;
        await this.publishApplication(applicationId, 'matching');
      } catch (error) {
        this.logger.warn({
          event: 'application_match_current_repair_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Current match pointer repair failed; retrying on the next reconcile',
        });
      }
    }
    return repaired;
  }

  /**
   * Creates the initial automatic hybrid analysis for applications that never
   * had one (for example when apply-time enqueue found no successful parse) and
   * re-bases applications whose pinned parse run is missing, failed or has no
   * stored profile onto a usable run. Failures are isolated per application;
   * terminal runs are never revived.
   */
  async enqueueMissingHybridRuns(limit = 200): Promise<number> {
    const missing =
      await this.matchingRepository.findApplicationsMissingHybridRun(limit);
    const repin =
      await this.matchingRepository.findApplicationsNeedingSnapshotRepin(limit);
    const seen = new Set(missing.map((target) => target.id));
    return this.enqueueHybridBatch([
      ...missing,
      ...repin.filter((target) => !seen.has(target.id)),
    ]);
  }

  /**
   * Called after a resume parse run finished: applications of that CV whose
   * pin is missing, failed or profileless are re-based onto the new run and
   * matching is enqueued. Applications with a good pin are left untouched.
   */
  async enqueueForParsedResume(parseRunPublicId: string): Promise<number> {
    const run =
      await this.resumeParseRunsRepository.findByPublicIdWithPipeline(
        parseRunPublicId,
      );
    if (!run || run.status !== 'SUCCEEDED') return 0;
    const targets =
      await this.matchingRepository.findApplicationsNeedingSnapshotRepin(
        200,
        run.resumeVersionId,
      );
    return this.enqueueHybridBatch(targets);
  }

  private async enqueueHybridBatch(
    targets: ApplicationMatchingTarget[],
  ): Promise<number> {
    let enqueued = 0;
    let failed = 0;
    for (const target of targets) {
      try {
        await this.enqueue(target, 'hybrid');
        enqueued += 1;
        // The snapshot pin may have moved to a usable analysis while enqueuing.
        await this.publishApplication(target.id, 'resume-analysis');
      } catch (error) {
        failed += 1;
        this.logger.warn({
          event: 'application_match_initial_enqueue_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Initial hybrid matching could not be enqueued; retrying on the next reconcile',
        });
      }
    }
    if (failed > 0)
      this.logger.warn({
        event: 'application_match_initial_enqueue_summary',
        enqueued,
        failed,
        message: 'Some applications are still missing initial analysis',
      });
    return enqueued;
  }

  async processApplicationMatching(
    runPublicId: string,
    options: { finalAttempt?: boolean } = {},
  ): Promise<void> {
    const run = await this.applicationMatchRunsRepository.claim(runPublicId);
    if (!run) {
      if (
        !(await this.applicationMatchRunsRepository.findByPublicId(runPublicId))
      )
        throw new QueuedWorkloadError(
          'APPLICATION_MATCH_RUN_NOT_FOUND',
          'Application match run does not exist',
          false,
        );
      return;
    }
    await this.publishApplication(run.applicationId, 'matching');
    const interval = Math.max(
      1,
      Math.min(
        10_000,
        Math.floor(this.config.getOrThrow<number>('ai.staleRunAfterMs') / 3),
      ),
    );
    const heartbeat = new RunHeartbeat(
      interval,
      () =>
        this.applicationMatchRunsRepository.heartbeat(run.id, run.claimToken),
      (error) =>
        this.logger.warn({
          event: 'application_match_heartbeat_failed',
          runPublicId: run.publicId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Heartbeat write failed; ownership is re-verified by the next heartbeat and fenced final writes',
        }),
    );
    try {
      const inputs = await this.loadInputs(run);
      if (heartbeat.lost) return;
      let result: { persistence: CalculatedApplicationMatch };
      switch (run.pipelineVersion.code) {
        case MATCHING_BASELINE_PIPELINE_CODE:
          result = this.applicationBaselineMatchingService.calculate(inputs);
          break;
        case MATCHING_SEMANTIC_PIPELINE_CODE:
          result = await this.applicationSemanticSkillMatchingService.calculate(
            inputs,
            heartbeat.signal,
          );
          break;
        case MATCHING_HYBRID_PIPELINE_CODE: {
          const dependencies = await this.loadHybridDependencies(
            run.pipelineVersion.config,
          );
          if (heartbeat.lost) return;
          result = await this.applicationHybridMatchingService.calculate(
            { ...inputs, ...dependencies },
            heartbeat.signal,
          );
          break;
        }
        default:
          throw new QueuedWorkloadError(
            'APPLICATION_MATCH_PIPELINE_UNKNOWN',
            'Unsupported matching pipeline',
            false,
          );
      }
      if (heartbeat.lost) return;
      const persisted =
        await this.applicationMatchRunsRepository.persistSucceeded(
          run.id,
          run.claimToken,
          result.persistence,
          {
            makeCurrent:
              run.pipelineVersion.code === MATCHING_HYBRID_PIPELINE_CODE,
          },
        );
      if (persisted)
        await this.publishApplication(run.applicationId, 'matching');
      return;
    } catch (error) {
      if (heartbeat.lost) return;
      const failure = this.classifyFailure(error);
      const retryable = failure.retryable && options.finalAttempt === false;
      const input = { errorCode: failure.code, errorMessage: failure.message };
      const owned = retryable
        ? await this.applicationMatchRunsRepository.markRetryPending(
            run.id,
            run.claimToken,
            input,
          )
        : await this.applicationMatchRunsRepository.markFailed(
            run.id,
            run.claimToken,
            input,
          );
      if (!owned) return;
      await this.publishApplication(run.applicationId, 'matching');
      throw new QueuedWorkloadError(failure.code, failure.message, retryable);
    } finally {
      heartbeat.stop();
    }
  }

  /** Post-commit hint; never lets a lookup or publish problem alter control flow. */
  private async publishApplication(
    applicationId: bigint,
    resource: ApplicationRealtimeResource,
  ): Promise<void> {
    let publicId: string | null;
    try {
      publicId =
        await this.applicationMatchRunsRepository.findApplicationPublicId(
          applicationId,
        );
    } catch (error) {
      this.logger.warn({
        event: 'application_match_realtime_lookup_failed',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return;
    }
    if (publicId) await this.realtime.applicationChanged(publicId, resource);
  }

  private async loadInputs(
    run: ClaimedApplicationMatchRun,
  ): Promise<ApplicationMatchingInputs> {
    const [application, requirements, parseRun] = await Promise.all([
      this.matchingRepository.findApplicationSource(run.applicationId),
      this.jobSkillRequirementsService.getSnapshot(run.jobVersionId),
      this.resumeParseRunsRepository.findByIdWithResult(run.resumeParseRunId),
    ]);
    if (!application || !requirements || !parseRun)
      throw new NotFoundException('Matching source input does not exist');
    if (
      application.jobVersionId !== run.jobVersionId ||
      requirements.jobVersionId !== run.jobVersionId ||
      parseRun.resumeVersionId !== application.resumeVersionId ||
      parseRun.status !== 'SUCCEEDED' ||
      run.pipelineVersion.pipelineType !== MATCHING_PIPELINE_TYPE
    )
      throw new BadRequestException('Matching source inputs are incompatible');
    return {
      application,
      requirements,
      parseRun,
      pipeline: run.pipelineVersion,
    };
  }

  private async loadHybridDependencies(config: unknown) {
    const invalid = () =>
      new QueuedWorkloadError(
        'MATCHING_PIPELINE_CONFIG_INVALID',
        'Hybrid matching dependencies are invalid',
        false,
      );
    if (!this.isRecord(config) || !this.isRecord(config.sourcePipelines))
      throw invalid();
    const { baseline, semantic } = config.sourcePipelines;
    if (
      typeof baseline !== 'string' ||
      !baseline.trim() ||
      typeof semantic !== 'string' ||
      !semantic.trim()
    )
      throw invalid();
    const [baselinePipeline, semanticPipeline] = await Promise.all([
      this.matchingRepository.findPipelineByCodeAndType(
        baseline,
        MATCHING_PIPELINE_TYPE,
      ),
      this.matchingRepository.findPipelineByCodeAndType(
        semantic,
        MATCHING_PIPELINE_TYPE,
      ),
    ]);
    if (
      !baselinePipeline ||
      !semanticPipeline ||
      baselinePipeline.code !== MATCHING_BASELINE_PIPELINE_CODE ||
      semanticPipeline.code !== MATCHING_SEMANTIC_PIPELINE_CODE
    )
      throw invalid();
    return { baselinePipeline, semanticPipeline };
  }

  private classifyFailure(error: unknown): {
    code: string;
    message: string;
    retryable: boolean;
  } {
    if (error instanceof QueuedWorkloadError) return error;
    const message =
      error instanceof Error ? error.message : 'Application matching failed';
    if (error instanceof BadRequestException)
      return { code: 'MATCHING_INPUT_INVALID', message, retryable: false };
    if (error instanceof NotFoundException)
      return { code: 'MATCHING_INPUT_NOT_FOUND', message, retryable: false };
    if (error instanceof InternalServerErrorException)
      return { code: 'MATCHING_FAILED', message, retryable: false };
    if (error instanceof AiClientError)
      return {
        code: error.code,
        message,
        retryable:
          error.code === 'AI_TIMEOUT' ||
          error.code === 'AI_UNAVAILABLE' ||
          error.statusCode === 429 ||
          (error.statusCode != null &&
            error.statusCode >= 500 &&
            error.statusCode <= 599),
      };
    return { code: 'MATCHING_FAILED', message, retryable: true };
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
