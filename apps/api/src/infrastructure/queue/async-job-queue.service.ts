import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, type Job } from 'bullmq';
import { getRequestId } from '../../common/request-context';
import { MetricsService } from '../metrics/metrics.service';
import { createQueueConnection } from './queue.connection';
import {
  AI_JOB_QUEUE,
  APPLICATION_MATCHING_JOB,
  CV_JOB_ASSESSMENT_JOB,
  CANDIDATE_JOB_RECOMMENDATION_JOB,
  JOB_INTELLIGENCE_JOB,
  RESUME_PARSE_JOB,
  type AiJobName,
} from './queue.constants';
import type { AiJobPayloadV1, QueueSnapshot } from './queue.types';

@Injectable()
export class AsyncJobQueueService implements OnModuleDestroy {
  private readonly queue: Queue<AiJobPayloadV1, void, AiJobName>;
  private readonly maxAttempts: number;
  private readonly backoffMs: number;

  constructor(
    config: ConfigService,
    private readonly metrics: MetricsService,
  ) {
    this.queue = new Queue<AiJobPayloadV1, void, AiJobName>(AI_JOB_QUEUE, {
      connection: createQueueConnection(config),
      prefix: config.getOrThrow<string>('queue.prefix'),
    });
    this.maxAttempts = config.getOrThrow<number>('queue.maxAttempts');
    this.backoffMs = config.getOrThrow<number>('queue.backoffMs');
  }

  async onModuleDestroy() {
    await this.queue.close();
  }

  enqueueResumeParse(runId: string, requestId = getRequestId()) {
    return this.enqueue(RESUME_PARSE_JOB, runId, requestId);
  }

  enqueueApplicationMatching(runId: string, requestId = getRequestId()) {
    return this.enqueue(APPLICATION_MATCHING_JOB, runId, requestId);
  }

  enqueueJobIntelligence(runId: string, requestId = getRequestId()) {
    return this.enqueue(JOB_INTELLIGENCE_JOB, runId, requestId);
  }

  enqueueCandidateJobRecommendations(
    runId: string,
    requestId = getRequestId(),
  ) {
    return this.enqueue(CANDIDATE_JOB_RECOMMENDATION_JOB, runId, requestId);
  }

  enqueueCvJobAssessment(runId: string, requestId = getRequestId()) {
    return this.enqueue(CV_JOB_ASSESSMENT_JOB, runId, requestId);
  }

  async checkReady(): Promise<void> {
    await this.queue.waitUntilReady();
  }

  async snapshot(): Promise<QueueSnapshot> {
    const counts = await this.queue.getJobCounts(
      'waiting',
      'delayed',
      'active',
      'completed',
      'failed',
    );
    const oldest = await this.queue.getJobs(['waiting', 'delayed'], 0, 0, true);
    return {
      waiting: counts.waiting ?? 0,
      delayed: counts.delayed ?? 0,
      active: counts.active ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
      oldestQueuedAt: oldest[0]?.timestamp ?? null,
    };
  }

  private async enqueue(name: AiJobName, runId: string, requestId?: string) {
    const jobId = `${name}__${runId}`;
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing && !(await this.shouldReplace(existing))) {
        this.metrics.observeQueueEnqueue(AI_JOB_QUEUE, name, 'reused');
        return existing;
      }
      if (existing) await existing.remove();
      const job = await this.queue.add(
        name,
        { version: 1, runId, ...(requestId ? { requestId } : {}) },
        {
          jobId,
          attempts: this.maxAttempts,
          backoff: { type: 'exponential', delay: this.backoffMs },
          removeOnComplete: { age: 86400, count: 1000 },
          removeOnFail: { age: 604800, count: 5000 },
        },
      );
      this.metrics.observeQueueEnqueue(AI_JOB_QUEUE, name, 'queued');
      return job;
    } catch (error) {
      this.metrics.observeQueueEnqueue(AI_JOB_QUEUE, name, 'failed');
      throw error;
    }
  }

  private async shouldReplace(job: Job<AiJobPayloadV1, void, AiJobName>) {
    const state = await job.getState();
    return state === 'completed' || state === 'failed';
  }
}
