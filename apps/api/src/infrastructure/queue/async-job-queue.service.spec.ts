import { describe, expect, it, jest } from '@jest/globals';
import type { Job, Queue } from 'bullmq';
import type { MetricsService } from '../metrics/metrics.service';
import { AsyncJobQueueService } from './async-job-queue.service';
import { JOB_INTELLIGENCE_JOB, RESUME_PARSE_JOB } from './queue.constants';
import type { AiJobPayloadV1 } from './queue.types';

function createService() {
  const getJob = jest.fn();
  const add = jest.fn();
  const getJobCounts = jest.fn();
  const getJobs = jest.fn();
  const waitUntilReady = jest.fn();
  const close = jest.fn();
  const queue = {
    getJob,
    add,
    getJobCounts,
    getJobs,
    waitUntilReady,
    close,
  } as unknown as Queue<
    AiJobPayloadV1,
    void,
    typeof RESUME_PARSE_JOB | typeof JOB_INTELLIGENCE_JOB
  >;
  const observeQueueEnqueue = jest.fn();
  const service = Object.create(
    AsyncJobQueueService.prototype,
  ) as AsyncJobQueueService;
  Object.assign(service, {
    queue,
    maxAttempts: 4,
    backoffMs: 2000,
    metrics: { observeQueueEnqueue } as unknown as MetricsService,
  });
  return {
    service,
    getJob,
    add,
    getJobCounts,
    getJobs,
    waitUntilReady,
    close,
    observeQueueEnqueue,
  };
}

describe('AsyncJobQueueService', () => {
  it('reuses an existing non-terminal job with the same durable run id', async () => {
    const mocks = createService();
    const existing = {
      getState: jest.fn(async () => 'waiting'),
    } as unknown as Job<AiJobPayloadV1>;
    mocks.getJob.mockResolvedValue(existing as never);

    await expect(
      mocks.service.enqueueResumeParse('run-1', 'request-1'),
    ).resolves.toBe(existing);
    expect(mocks.add).not.toHaveBeenCalled();
    expect(mocks.observeQueueEnqueue).toHaveBeenCalledWith(
      'ai-workloads',
      RESUME_PARSE_JOB,
      'reused',
    );
  });

  it('replaces terminal queue history and preserves the versioned payload contract', async () => {
    const mocks = createService();
    const remove = jest.fn(async () => undefined);
    mocks.getJob.mockResolvedValue({
      getState: jest.fn(async () => 'failed'),
      remove,
    } as never);
    const added = { id: 'job' };
    mocks.add.mockResolvedValue(added as never);

    await expect(
      mocks.service.enqueueJobIntelligence('run-2', 'request-2'),
    ).resolves.toBe(added);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mocks.add).toHaveBeenCalledWith(
      JOB_INTELLIGENCE_JOB,
      { version: 1, runId: 'run-2', requestId: 'request-2' },
      expect.objectContaining({
        jobId: `${JOB_INTELLIGENCE_JOB}__run-2`,
        attempts: 4,
        backoff: { type: 'exponential', delay: 2000 },
      }),
    );
  });

  it('reports queue state for readiness and operational metrics', async () => {
    const mocks = createService();
    mocks.waitUntilReady.mockResolvedValue(undefined as never);
    mocks.getJobCounts.mockResolvedValue({
      waiting: 2,
      delayed: 1,
      active: 3,
      completed: 5,
      failed: 4,
    } as never);
    mocks.getJobs.mockResolvedValue([{ timestamp: 1000 }] as never);

    await expect(mocks.service.checkReady()).resolves.toBeUndefined();
    await expect(mocks.service.snapshot()).resolves.toEqual({
      waiting: 2,
      delayed: 1,
      active: 3,
      completed: 5,
      failed: 4,
      oldestQueuedAt: 1000,
    });
  });
});
