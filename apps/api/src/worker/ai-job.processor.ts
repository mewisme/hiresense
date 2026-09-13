import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { Job, UnrecoverableError, Worker } from 'bullmq';
import { resolveRequestId, runWithRequestId } from '../common/request-context';
import { MetricsService } from '../infrastructure/metrics/metrics.service';
import { createQueueConnection } from '../infrastructure/queue/queue.connection';
import {
  AI_JOB_QUEUE,
  JOB_INTELLIGENCE_JOB,
  RESUME_PARSE_JOB,
  type AiJobName,
} from '../infrastructure/queue/queue.constants';
import type { AiJobPayloadV1 } from '../infrastructure/queue/queue.types';
import { QueuedWorkloadError } from '../infrastructure/queue/queued-workload.error';
import { JobIntelligenceService } from '../modules/jobs/job-intelligence.service';
import { ResumeParsingService } from '../modules/resume-parsing/resume-parsing.service';

@Injectable()
export class AiJobProcessor implements OnModuleInit, OnModuleDestroy {
  private worker?: Worker<AiJobPayloadV1, void, AiJobName>;

  constructor(
    private readonly config: ConfigService,
    private readonly resumeParsing: ResumeParsingService,
    private readonly jobIntelligence: JobIntelligenceService,
    private readonly metrics: MetricsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AiJobProcessor.name);
  }

  onModuleInit() {
    this.worker = new Worker<AiJobPayloadV1, void, AiJobName>(
      AI_JOB_QUEUE,
      (job) => this.process(job),
      {
        connection: createQueueConnection(this.config),
        prefix: this.config.getOrThrow<string>('queue.prefix'),
        concurrency: this.config.getOrThrow<number>('queue.workerConcurrency'),
        autorun: false,
      },
    );
    void this.worker.run();
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  async process(job: Job<AiJobPayloadV1, void, AiJobName>): Promise<void> {
    const startedAt = performance.now();
    const payload = this.validatePayload(job);
    const requestId = resolveRequestId(payload.requestId);
    const attempts = job.opts.attempts ?? 1;
    const finalAttempt = job.attemptsMade + 1 >= attempts;

    return runWithRequestId(requestId, async () => {
      this.logger.info(
        {
          event: 'worker_job_started',
          queue: AI_JOB_QUEUE,
          jobId: job.id,
          jobType: job.name,
          runId: payload.runId,
          requestId,
          attempt: job.attemptsMade + 1,
          attempts,
        },
        'Worker job started',
      );
      try {
        if (job.name === RESUME_PARSE_JOB)
          await this.resumeParsing.processQueuedRun(payload.runId, {
            finalAttempt,
          });
        else if (job.name === JOB_INTELLIGENCE_JOB)
          await this.jobIntelligence.processQueuedRun(payload.runId, {
            finalAttempt,
          });
        else
          throw new UnrecoverableError(`Unsupported AI job type: ${job.name}`);

        const durationSeconds = (performance.now() - startedAt) / 1000;
        this.metrics.observeWorkerJob(
          AI_JOB_QUEUE,
          job.name,
          'succeeded',
          durationSeconds,
        );
        this.logger.info(
          {
            event: 'worker_job_succeeded',
            queue: AI_JOB_QUEUE,
            jobId: job.id,
            jobType: job.name,
            runId: payload.runId,
            requestId,
            durationMs: Math.round(durationSeconds * 100000) / 100,
          },
          'Worker job succeeded',
        );
      } catch (error) {
        const durationSeconds = (performance.now() - startedAt) / 1000;
        if (error instanceof QueuedWorkloadError) {
          if (error.retryable && !finalAttempt) {
            this.metrics.observeWorkerRetry(AI_JOB_QUEUE, job.name);
            this.metrics.observeWorkerJob(
              AI_JOB_QUEUE,
              job.name,
              'retry',
              durationSeconds,
            );
          } else {
            this.metrics.observeWorkerJob(
              AI_JOB_QUEUE,
              job.name,
              'failed',
              durationSeconds,
            );
          }
          this.logger.warn(
            {
              event: 'worker_job_failed',
              queue: AI_JOB_QUEUE,
              jobId: job.id,
              jobType: job.name,
              runId: payload.runId,
              requestId,
              code: error.code,
              retryable: error.retryable && !finalAttempt,
              durationMs: Math.round(durationSeconds * 100000) / 100,
            },
            error.message,
          );
          if (!error.retryable) throw new UnrecoverableError(error.message);
        }
        throw error;
      }
    });
  }

  private validatePayload(
    job: Job<AiJobPayloadV1, void, AiJobName>,
  ): AiJobPayloadV1 {
    const payload = job.data as unknown;
    if (
      typeof payload !== 'object' ||
      payload === null ||
      (payload as { version?: unknown }).version !== 1 ||
      typeof (payload as { runId?: unknown }).runId !== 'string' ||
      !(payload as { runId: string }).runId.trim()
    )
      throw new UnrecoverableError('Invalid AI job payload');
    return payload as AiJobPayloadV1;
  }
}
