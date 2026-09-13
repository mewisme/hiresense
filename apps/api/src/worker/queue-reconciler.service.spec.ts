import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { PinoLogger } from 'nestjs-pino';
import type { AsyncJobQueueService } from '../infrastructure/queue/async-job-queue.service';
import type { JobIntelligenceRunsRepository } from '../modules/jobs/repositories/job-intelligence-runs.repository';
import type { ResumeParseRunsRepository } from '../modules/resume-parsing/repositories/resume-parse-runs.repository';
import { QueueReconcilerService } from './queue-reconciler.service';

describe('QueueReconcilerService', () => {
  it('recovers stale processing runs and reconstructs pending delivery from PostgreSQL', async () => {
    const enqueueResumeParse = jest.fn(async () => undefined);
    const enqueueJobIntelligence = jest.fn(async () => undefined);
    const resumeRuns = {
      resetStaleProcessingToPending: jest.fn(async () => 1),
      findPendingIds: jest.fn(async () => ['resume-1', 'resume-2']),
    } as unknown as ResumeParseRunsRepository;
    const jobRuns = {
      resetStaleProcessingToPending: jest.fn(async () => 2),
      findPendingIds: jest.fn(async () => ['job-1']),
    } as unknown as JobIntelligenceRunsRepository;
    const config = {
      getOrThrow: jest.fn((key: string) =>
        key === 'ai.staleRunAfterMs' ? 300000 : 30000,
      ),
    } as unknown as ConfigService;
    const service = new QueueReconcilerService(
      config,
      {
        enqueueResumeParse,
        enqueueJobIntelligence,
      } as unknown as AsyncJobQueueService,
      resumeRuns,
      jobRuns,
      {
        setContext: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
      } as unknown as PinoLogger,
    );

    await service.reconcile();

    expect(enqueueResumeParse).toHaveBeenCalledTimes(2);
    expect(enqueueResumeParse).toHaveBeenCalledWith('resume-1');
    expect(enqueueJobIntelligence).toHaveBeenCalledWith('job-1');
    expect(resumeRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
    expect(jobRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
  });
});
