import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { PinoLogger } from 'nestjs-pino';
import { UnrecoverableError, type Job } from 'bullmq';
import type { MetricsService } from '../infrastructure/metrics/metrics.service';
import {
  JOB_INTELLIGENCE_JOB,
  RESUME_PARSE_JOB,
  type AiJobName,
} from '../infrastructure/queue/queue.constants';
import type { AiJobPayloadV1 } from '../infrastructure/queue/queue.types';
import { QueuedWorkloadError } from '../infrastructure/queue/queued-workload.error';
import type { JobIntelligenceService } from '../modules/jobs/job-intelligence.service';
import type { ResumeParsingService } from '../modules/resume-parsing/resume-parsing.service';
import { AiJobProcessor } from './ai-job.processor';

function createProcessor() {
  const processResume = jest.fn(async () => undefined);
  const processJob = jest.fn(async () => undefined);
  const observeWorkerJob = jest.fn();
  const observeWorkerRetry = jest.fn();
  const processor = new AiJobProcessor(
    { getOrThrow: jest.fn() } as unknown as ConfigService,
    { processQueuedRun: processResume } as unknown as ResumeParsingService,
    { processQueuedRun: processJob } as unknown as JobIntelligenceService,
    { observeWorkerJob, observeWorkerRetry } as unknown as MetricsService,
    {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
    } as unknown as PinoLogger,
  );
  return {
    processor,
    processResume,
    processJob,
    observeWorkerJob,
    observeWorkerRetry,
  };
}

function job(
  name: AiJobName,
  data: AiJobPayloadV1 = { version: 1, runId: 'run-1', requestId: 'request-1' },
  attemptsMade = 0,
): Job<AiJobPayloadV1, void, AiJobName> {
  return {
    id: `${name}__run-1`,
    name,
    data,
    attemptsMade,
    opts: { attempts: 4 },
  } as Job<AiJobPayloadV1, void, AiJobName>;
}

describe('AiJobProcessor', () => {
  it('dispatches versioned resume jobs and records success', async () => {
    const mocks = createProcessor();
    await expect(
      mocks.processor.process(job(RESUME_PARSE_JOB)),
    ).resolves.toBeUndefined();
    expect(mocks.processResume).toHaveBeenCalledWith('run-1', {
      finalAttempt: false,
    });
    expect(mocks.processJob).not.toHaveBeenCalled();
    expect(mocks.observeWorkerJob).toHaveBeenCalledWith(
      'ai-workloads',
      RESUME_PARSE_JOB,
      'succeeded',
      expect.any(Number),
    );
  });

  it('lets retryable failures flow back to BullMQ with retry metrics', async () => {
    const mocks = createProcessor();
    mocks.processJob.mockRejectedValue(
      new QueuedWorkloadError('AI_TIMEOUT', 'AI timed out', true) as never,
    );
    await expect(
      mocks.processor.process(job(JOB_INTELLIGENCE_JOB)),
    ).rejects.toMatchObject({
      code: 'AI_TIMEOUT',
      retryable: true,
    });
    expect(mocks.observeWorkerRetry).toHaveBeenCalledWith(
      'ai-workloads',
      JOB_INTELLIGENCE_JOB,
    );
    expect(mocks.observeWorkerJob).toHaveBeenCalledWith(
      'ai-workloads',
      JOB_INTELLIGENCE_JOB,
      'retry',
      expect.any(Number),
    );
  });

  it('turns terminal failures into unrecoverable BullMQ failures', async () => {
    const mocks = createProcessor();
    mocks.processResume.mockRejectedValue(
      new QueuedWorkloadError(
        'SOURCE_FILE_EMPTY',
        'Resume PDF is empty',
        false,
      ) as never,
    );
    await expect(
      mocks.processor.process(job(RESUME_PARSE_JOB)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(mocks.observeWorkerRetry).not.toHaveBeenCalled();
  });

  it('rejects malformed payloads without invoking a workload', async () => {
    const mocks = createProcessor();
    await expect(
      mocks.processor.process(
        job(RESUME_PARSE_JOB, {
          version: 2,
          runId: '',
        } as unknown as AiJobPayloadV1),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(mocks.processResume).not.toHaveBeenCalled();
  });
});
