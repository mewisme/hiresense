import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { UnrecoverableError, type Job } from 'bullmq';
import { getRequestId } from '../common/request-context';
import type { MetricsService } from '../infrastructure/metrics/metrics.service';
import {
  APPLICATION_MATCHING_JOB,
  CANDIDATE_JOB_RECOMMENDATION_JOB,
  CV_JOB_ASSESSMENT_JOB,
  JOB_INTELLIGENCE_JOB,
  RESUME_PARSE_JOB,
  type AiJobName,
} from '../infrastructure/queue/queue.constants';
import type { AiJobPayloadV1 } from '../infrastructure/queue/queue.types';
import { QueuedWorkloadError } from '../infrastructure/queue/queued-workload.error';
import type { JobIntelligenceService } from '../modules/jobs/job-intelligence.service';
import type { ResumeParsingService } from '../modules/resume-parsing/resume-parsing.service';
import type { ApplicationMatchingService } from '../modules/matching/application-matching.service';
import type { CandidateJobRecommendationsService } from '../modules/recommendations/candidate-job-recommendations.service';
import type { CvJobAssessmentService } from '../modules/matching/assessments/cv-job-assessment.service';
import { AiJobProcessor } from './ai-job.processor';

function createProcessor(
  processRecommendations = jest
    .fn<(runId: string, options: { finalAttempt?: boolean }) => Promise<void>>()
    .mockResolvedValue(undefined),
) {
  const processResume = jest.fn(async () => undefined);
  const processJob = jest.fn(async () => undefined);
  const processMatching = jest
    .fn<ApplicationMatchingService['processApplicationMatching']>()
    .mockResolvedValue(undefined);
  const enqueueForParsedResume = jest
    .fn<ApplicationMatchingService['enqueueForParsedResume']>()
    .mockResolvedValue(0);
  const observeWorkerJob = jest.fn();
  const observeWorkerRetry = jest.fn();
  const processAssessment = jest
    .fn<(runId: string, options: { finalAttempt: boolean }) => Promise<void>>()
    .mockResolvedValue(undefined);
  const processor = new AiJobProcessor(
    { getOrThrow: jest.fn() } as unknown as ConfigService,
    { processQueuedRun: processResume } as unknown as ResumeParsingService,
    { processQueuedRun: processJob } as unknown as JobIntelligenceService,
    {
      processApplicationMatching: processMatching,
      enqueueForParsedResume,
    } as unknown as ApplicationMatchingService,
    {
      processQueuedRun: processRecommendations,
    } as unknown as CandidateJobRecommendationsService,
    { observeWorkerJob, observeWorkerRetry } as unknown as MetricsService,
    {
      processQueuedRun: processAssessment,
    } as unknown as CvJobAssessmentService,
  );
  return {
    processor,
    processResume,
    processJob,
    processMatching,
    enqueueForParsedResume,
    processRecommendations,
    observeWorkerJob,
    observeWorkerRetry,
    processAssessment,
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

  it('dispatches CV/JD assessment jobs with finalAttempt and keeps failures bounded', async () => {
    const mocks = createProcessor();
    await mocks.processor.process(job(CV_JOB_ASSESSMENT_JOB));
    expect(mocks.processAssessment).toHaveBeenCalledWith('run-1', {
      finalAttempt: false,
    });
    await mocks.processor.process(job(CV_JOB_ASSESSMENT_JOB, undefined, 3));
    expect(mocks.processAssessment).toHaveBeenLastCalledWith('run-1', {
      finalAttempt: true,
    });
    expect(mocks.processMatching).not.toHaveBeenCalled();
    mocks.processAssessment.mockRejectedValueOnce(
      new QueuedWorkloadError('PAIR_ASSESSMENT_INVALID_OUTPUT', 'bad', false),
    );
    await expect(
      mocks.processor.process(job(CV_JOB_ASSESSMENT_JOB)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('re-bases matching after a resume parse and never fails the parse job on it', async () => {
    const mocks = createProcessor();
    await mocks.processor.process(job(RESUME_PARSE_JOB));
    expect(mocks.enqueueForParsedResume).toHaveBeenCalledWith('run-1');
    mocks.enqueueForParsedResume.mockRejectedValueOnce(new Error('queue down'));
    await expect(
      mocks.processor.process(job(RESUME_PARSE_JOB)),
    ).resolves.toBeUndefined();
    await mocks.processor.process(job(APPLICATION_MATCHING_JOB));
    expect(mocks.enqueueForParsedResume).toHaveBeenCalledTimes(2);
  });

  it.each([0, 3])(
    'passes matching finalAttempt for delivery %s',
    async (attemptsMade) => {
      const mocks = createProcessor();
      await mocks.processor.process(
        job(APPLICATION_MATCHING_JOB, undefined, attemptsMade),
      );
      expect(mocks.processMatching).toHaveBeenCalledWith('run-1', {
        finalAttempt: attemptsMade === 3,
      });
    },
  );

  it('retries bounded matching failures and terminates exhausted matching attempts', async () => {
    const mocks = createProcessor();
    mocks.processMatching.mockRejectedValueOnce(
      new QueuedWorkloadError('AI_TIMEOUT', 'timeout', true),
    );
    await expect(
      mocks.processor.process(job(APPLICATION_MATCHING_JOB)),
    ).rejects.toMatchObject({ retryable: true });
    mocks.processMatching.mockRejectedValueOnce(
      new QueuedWorkloadError('AI_TIMEOUT', 'timeout', false),
    );
    await expect(
      mocks.processor.process(job(APPLICATION_MATCHING_JOB, undefined, 3)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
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

  it('resumes durable recommendation work across retries and completes remaining pairs on the final attempt', async () => {
    const runId = 'recPublic001';
    const checkpoints = new Map<string, 'SUCCEEDED' | 'FAILED'>();
    const assessedPairs: string[] = [];
    let completed = false;
    const processRecommendations = jest.fn(
      async (id: string, { finalAttempt }: { finalAttempt?: boolean }) => {
        if (id !== runId) throw new Error('Unknown durable run');
        expect(getRequestId()).toBe('request-recommendations');
        for (const pair of ['direct-job', 'busy-job', 'adjacent-job']) {
          if (checkpoints.has(pair)) continue;
          if (pair === 'busy-job') {
            if (!finalAttempt)
              throw new QueuedWorkloadError(
                'LLM_BUSY',
                'Assessment busy',
                true,
              );
            checkpoints.set(pair, 'FAILED');
            continue;
          }
          assessedPairs.push(pair);
          checkpoints.set(pair, 'SUCCEEDED');
        }
        completed = true;
      },
    );
    const delivery: AiJobPayloadV1 = {
      version: 1,
      runId,
      requestId: 'request-recommendations',
    };

    await expect(
      createProcessor(processRecommendations).processor.process(
        job(CANDIDATE_JOB_RECOMMENDATION_JOB, delivery),
      ),
    ).rejects.toMatchObject({ code: 'LLM_BUSY', retryable: true });
    expect([...checkpoints]).toEqual([['direct-job', 'SUCCEEDED']]);
    expect(completed).toBe(false);

    // Reconstruct the worker: only persisted run state survives delivery retries.
    await expect(
      createProcessor(processRecommendations).processor.process(
        job(CANDIDATE_JOB_RECOMMENDATION_JOB, delivery, 3),
      ),
    ).resolves.toBeUndefined();
    expect(completed).toBe(true);
    expect([...checkpoints]).toEqual([
      ['direct-job', 'SUCCEEDED'],
      ['busy-job', 'FAILED'],
      ['adjacent-job', 'SUCCEEDED'],
    ]);
    expect(assessedPairs).toEqual(['direct-job', 'adjacent-job']);
  });

  it('stops retrying recommendation work when the service reports a terminal model failure', async () => {
    const mocks = createProcessor();
    mocks.processRecommendations.mockRejectedValue(
      new QueuedWorkloadError('LLM_DISABLED', 'Assessment unavailable', false),
    );

    await expect(
      mocks.processor.process(job(CANDIDATE_JOB_RECOMMENDATION_JOB)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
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
