import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { AsyncJobQueueService } from '../infrastructure/queue/async-job-queue.service';
import { JobIntelligenceRunsRepository } from '../modules/jobs/repositories/job-intelligence-runs.repository';
import { ResumeParseRunsRepository } from '../modules/resume-parsing/repositories/resume-parse-runs.repository';

@Injectable()
export class QueueReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly staleRunAfterMs: number;
  private readonly intervalMs: number;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    config: ConfigService,
    private readonly queue: AsyncJobQueueService,
    private readonly resumeRuns: ResumeParseRunsRepository,
    private readonly jobRuns: JobIntelligenceRunsRepository,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(QueueReconcilerService.name);
    this.staleRunAfterMs = config.getOrThrow<number>('ai.staleRunAfterMs');
    this.intervalMs = config.getOrThrow<number>('queue.reconcileIntervalMs');
  }

  onModuleInit() {
    void this.reconcile();
    this.timer = setInterval(() => void this.reconcile(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const cutoff = new Date(Date.now() - this.staleRunAfterMs);
      const [recoveredResumeRuns, recoveredJobRuns] = await Promise.all([
        this.resumeRuns.resetStaleProcessingToPending(cutoff),
        this.jobRuns.resetStaleProcessingToPending(cutoff),
      ]);
      const [resumeRunIds, jobRunIds] = await Promise.all([
        this.resumeRuns.findPendingIds(),
        this.jobRuns.findPendingIds(),
      ]);
      await Promise.all([
        ...resumeRunIds.map((id) => this.queue.enqueueResumeParse(id)),
        ...jobRunIds.map((id) => this.queue.enqueueJobIntelligence(id)),
      ]);
      if (
        recoveredResumeRuns ||
        recoveredJobRuns ||
        resumeRunIds.length ||
        jobRunIds.length
      )
        this.logger.info(
          {
            event: 'queue_reconciled',
            recoveredResumeRuns,
            recoveredJobRuns,
            pendingResumeRuns: resumeRunIds.length,
            pendingJobRuns: jobRunIds.length,
          },
          'Queue reconciled from PostgreSQL',
        );
    } catch (error) {
      this.logger.error(
        {
          event: 'queue_reconcile_failed',
          error: error instanceof Error ? error.message : String(error),
        },
        'Queue reconciliation failed',
      );
    } finally {
      this.running = false;
    }
  }
}
