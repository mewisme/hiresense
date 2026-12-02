import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type {
  AiPipelineVersion,
  ApplicationMatchRun,
} from '../../generated/prisma/client';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import { ApplicationMatchingService } from './application-matching.service';
import {
  MATCHING_BASELINE_PIPELINE_CODE,
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_SEMANTIC_PIPELINE_CODE,
} from './constants/matching.constants';
import {
  ApplicationMatchRunsRepository,
  type ClaimedApplicationMatchRun,
} from './repositories/application-match-runs.repository';
import { MatchingRepository } from './repositories/matching.repository';
import {
  ApplicationBaselineMatchingService,
  type ApplicationBaselineCalculation,
} from './services/application-baseline-matching.service';
import {
  ApplicationHybridMatchingService,
  type ApplicationHybridCalculation,
} from './services/application-hybrid-matching.service';
import {
  ApplicationSemanticSkillMatchingService,
  type ApplicationSemanticCalculation,
} from './services/application-semantic-skill-matching.service';
import { JobSkillRequirementsService } from './services/job-skill-requirements.service';
import type {
  ApplicationMatchingInputs,
  CalculatedApplicationMatch,
} from './types/application-matching-execution.type';

const token = '192a9c79-5239-4f72-9642-a5a9bed215eb';
const persistence: CalculatedApplicationMatch = {
  overallScore: 0,
  components: [],
  skillResults: [],
};

function createService(code = MATCHING_BASELINE_PIPELINE_CODE) {
  const pipeline = {
    id: 4n,
    publicId: 'Pipeline0001',
    code,
    pipelineType: 'MATCHING',
    isActive: false,
    config: {
      sourcePipelines: {
        baseline: MATCHING_BASELINE_PIPELINE_CODE,
        semantic: MATCHING_SEMANTIC_PIPELINE_CODE,
      },
    },
  } as unknown as AiPipelineVersion;
  const run = {
    id: 10n,
    publicId: 'MatchRun0001',
    applicationId: 1n,
    jobVersionId: 2n,
    resumeParseRunId: 3n,
    pipelineVersionId: 4n,
    pipelineVersion: pipeline,
    status: 'PROCESSING',
    claimToken: token,
    heartbeatAt: new Date(),
    createdAt: new Date(),
  } as ClaimedApplicationMatchRun;
  const application: ApplicationMatchingInputs['application'] = {
    id: 1n,
    publicId: 'Applicat0001',
    jobVersionId: 2n,
    resumeVersionId: 5n,
    jobVersion: { publicId: 'JobVers00001' },
    resumeVersion: { publicId: 'ResumeVer001' },
  };
  const parse = {
    id: 3n,
    resumeVersionId: 5n,
    status: 'SUCCEEDED',
    skills: [],
    experiences: [],
    educations: [],
  } as unknown as ApplicationMatchingInputs['parseRun'];
  const requirements: ApplicationMatchingInputs['requirements'] = {
    jobVersionId: 2n,
    jobId: 6n,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    skills: [],
    experienceMinMonths: null,
    experienceMaxMonths: null,
    educationMinDegree: null,
  };
  let status: string = 'PENDING';
  const claim = jest.fn<ApplicationMatchRunsRepository['claim']>(async () => {
    if (status !== 'PENDING') return null;
    status = 'PROCESSING';
    return run;
  });
  const findByPublicId = jest.fn(async () => ({ ...run, status }));
  const heartbeat = jest
    .fn<ApplicationMatchRunsRepository['heartbeat']>()
    .mockResolvedValue(true);
  const markRetryPending = jest.fn<
    ApplicationMatchRunsRepository['markRetryPending']
  >(async () => {
    status = 'PENDING';
    return true;
  });
  const markFailed = jest.fn<ApplicationMatchRunsRepository['markFailed']>(
    async () => {
      status = 'FAILED';
      return true;
    },
  );
  const persistSucceeded = jest.fn<
    ApplicationMatchRunsRepository['persistSucceeded']
  >(async () => {
    status = 'SUCCEEDED';
    return true;
  });
  const createOrReusePending = jest.fn(async () => ({ ...run, status }));
  const requeueNonTransientFailed = jest.fn(
    async (): Promise<ApplicationMatchRun | null> => null,
  );
  const findApplicationPublicId = jest.fn(async () => application.publicId);
  const realtime = { applicationChanged: jest.fn(async () => undefined) };
  const findApplicationSource = jest
    .fn<MatchingRepository['findApplicationSource']>()
    .mockResolvedValue(application);
  const findByIdWithResult = jest
    .fn<ResumeParseRunsRepository['findByIdWithResult']>()
    .mockResolvedValue(parse);
  const getSnapshot = jest
    .fn<JobSkillRequirementsService['getSnapshot']>()
    .mockResolvedValue(requirements);
  const findActivePipelineByCodeAndType = jest.fn(async () => pipeline);
  const findPipelineByCodeAndType = jest.fn<
    MatchingRepository['findPipelineByCodeAndType']
  >(async (dependency) => ({
    ...pipeline,
    id: dependency === MATCHING_BASELINE_PIPELINE_CODE ? 11n : 12n,
    code: dependency,
  }));
  const findLatestSucceededByResumeVersionId = jest.fn(async () => parse);
  const baselineCalculate = jest
    .fn<ApplicationBaselineMatchingService['calculate']>()
    .mockReturnValue({ persistence } as ApplicationBaselineCalculation);
  const semanticCalculate = jest
    .fn<ApplicationSemanticSkillMatchingService['calculate']>()
    .mockResolvedValue({ persistence } as ApplicationSemanticCalculation);
  const hybridCalculate = jest
    .fn<ApplicationHybridMatchingService['calculate']>()
    .mockResolvedValue({ persistence } as ApplicationHybridCalculation);
  const enqueueApplicationMatching = jest.fn(async () => undefined);
  const findApplicationsMissingHybridRun = jest
    .fn<MatchingRepository['findApplicationsMissingHybridRun']>()
    .mockResolvedValue([]);
  const findApplicationsNeedingCurrentRepair = jest
    .fn<MatchingRepository['findApplicationsNeedingCurrentRepair']>()
    .mockResolvedValue([]);
  const repairCurrent = jest
    .fn<ApplicationMatchRunsRepository['repairCurrent']>()
    .mockResolvedValue(false);
  const findApplicationsNeedingSnapshotRepin = jest
    .fn<MatchingRepository['findApplicationsNeedingSnapshotRepin']>()
    .mockResolvedValue([]);
  const resolveSnapshotParseRunId = jest
    .fn<MatchingRepository['resolveSnapshotParseRunId']>()
    .mockResolvedValue(3n);
  const adoptLatestProfiledParseRun = jest
    .fn<MatchingRepository['adoptLatestProfiledParseRun']>()
    .mockResolvedValue(9n);
  const findByPublicIdWithPipeline = jest.fn(async () => ({
    id: 3n,
    resumeVersionId: 5n,
    status: 'SUCCEEDED',
  }));
  const service = new ApplicationMatchingService(
    {
      claim,
      findByPublicId,
      heartbeat,
      markRetryPending,
      markFailed,
      persistSucceeded,
      createOrReusePending,
      findApplicationPublicId,
      repairCurrent,
      requeueNonTransientFailed,
    } as unknown as ApplicationMatchRunsRepository,
    {
      findApplicationSource,
      findApplicationsMissingHybridRun,
      findApplicationsNeedingSnapshotRepin,
      findApplicationsNeedingCurrentRepair,
      findActivePipelineByCodeAndType,
      findPipelineByCodeAndType,
      resolveSnapshotParseRunId,
      adoptLatestProfiledParseRun,
    } as unknown as MatchingRepository,
    {
      findByIdWithResult,
      findLatestSucceededByResumeVersionId,
      findByPublicIdWithPipeline,
    } as unknown as ResumeParseRunsRepository,
    {
      calculate: baselineCalculate,
    } as unknown as ApplicationBaselineMatchingService,
    {
      calculate: hybridCalculate,
    } as unknown as ApplicationHybridMatchingService,
    {
      calculate: semanticCalculate,
    } as unknown as ApplicationSemanticSkillMatchingService,
    { enqueueApplicationMatching } as unknown as AsyncJobQueueService,
    { getSnapshot } as unknown as JobSkillRequirementsService,
    {
      getOrThrow: jest.fn((key: string) =>
        key === 'queue.recovery' ? { maxAttempts: 3 } : 30_000,
      ),
    } as unknown as ConfigService,
    realtime as unknown as DomainRealtimePublisher,
  );
  return {
    service,
    run,
    pipeline,
    application,
    parse,
    requirements,
    claim,
    findByPublicId,
    heartbeat,
    markRetryPending,
    markFailed,
    persistSucceeded,
    createOrReusePending,
    findApplicationPublicId,
    realtime,
    findApplicationSource,
    findApplicationsMissingHybridRun,
    findApplicationsNeedingSnapshotRepin,
    findApplicationsNeedingCurrentRepair,
    repairCurrent,
    requeueNonTransientFailed,
    resolveSnapshotParseRunId,
    adoptLatestProfiledParseRun,
    findByPublicIdWithPipeline,
    findActivePipelineByCodeAndType,
    findByIdWithResult,
    getSnapshot,
    findPipelineByCodeAndType,
    findLatestSucceededByResumeVersionId,
    baselineCalculate,
    semanticCalculate,
    hybridCalculate,
    enqueueApplicationMatching,
    setStatus: (value: string) => {
      status = value;
    },
  };
}

afterEach(() => jest.useRealTimers());

describe('ApplicationMatchingService durable lifecycle', () => {
  it('keys enqueue by application, submitted job, snapshot parse and pipeline; a new snapshot creates a new key', async () => {
    const f = createService();
    await f.service.enqueue(f.application, 'baseline');
    expect(f.createOrReusePending).toHaveBeenLastCalledWith({
      applicationId: 1n,
      jobVersionId: 2n,
      resumeParseRunId: 3n,
      pipelineVersionId: 4n,
      idempotencyKey: 'application-match-v2:1:2:3:4',
    });
    expect(f.resolveSnapshotParseRunId).toHaveBeenLastCalledWith(1n);
    f.resolveSnapshotParseRunId.mockResolvedValueOnce(9n);
    await f.service.enqueue(f.application, 'baseline');
    expect(f.createOrReusePending).toHaveBeenLastCalledWith(
      expect.objectContaining({
        resumeParseRunId: 9n,
        idempotencyKey: 'application-match-v2:1:2:9:4',
      }),
    );
  });

  it('matches the pinned snapshot, not the latest succeeded parse of the resume version', async () => {
    const f = createService();
    // A candidate reparse created a newer run; the repository keeps the good pin.
    f.findLatestSucceededByResumeVersionId.mockResolvedValue({
      ...f.parse,
      id: 99n,
    });
    await f.service.enqueue(f.application);
    expect(f.createOrReusePending).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeParseRunId: 3n }),
    );
    expect(f.findLatestSucceededByResumeVersionId).not.toHaveBeenCalled();
  });

  it('re-queues a FAILED run on explicit retry through the bounded recovery counter', async () => {
    const f = createService();
    f.setStatus('FAILED');
    f.requeueNonTransientFailed.mockResolvedValueOnce({
      ...f.run,
      status: 'PENDING',
    } as never);
    const run = await f.service.enqueue(f.application, 'hybrid', {
      userInitiated: true,
    });
    expect(f.requeueNonTransientFailed).toHaveBeenCalledWith(f.run.id, 3);
    expect(run.status).toBe('PENDING');
    expect(f.enqueueApplicationMatching).toHaveBeenCalledWith(f.run.publicId);
  });

  it('leaves a FAILED run untouched when the retry cap is spent or the call is automatic', async () => {
    const f = createService();
    f.setStatus('FAILED');
    f.requeueNonTransientFailed.mockResolvedValueOnce(null);
    const capped = await f.service.enqueue(f.application, 'hybrid', {
      userInitiated: true,
    });
    expect(capped.status).toBe('FAILED');
    await f.service.enqueue(f.application, 'hybrid');
    expect(f.requeueNonTransientFailed).toHaveBeenCalledTimes(1);
    expect(f.enqueueApplicationMatching).not.toHaveBeenCalled();
  });

  it('fails without queueing when no parse run can serve as snapshot or no pipeline is active', async () => {
    const f = createService();
    f.resolveSnapshotParseRunId.mockResolvedValueOnce(null);
    await expect(f.service.enqueue(f.application)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(f.createOrReusePending).not.toHaveBeenCalled();
    f.findActivePipelineByCodeAndType.mockResolvedValueOnce(null as never);
    await expect(f.service.enqueue(f.application)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(f.resolveSnapshotParseRunId).toHaveBeenCalledTimes(1);
  });

  it.each(['PROCESSING', 'SUCCEEDED', 'FAILED'])(
    'reuses %s without queueing or resetting it',
    async (status) => {
      const f = createService();
      f.setStatus(status);
      await expect(f.service.enqueue(f.application)).resolves.toMatchObject({
        publicId: f.run.publicId,
        status,
      });
      expect(f.enqueueApplicationMatching).not.toHaveBeenCalled();
    },
  );

  it('retains durable pending work when queue publication fails', async () => {
    const f = createService();
    f.enqueueApplicationMatching.mockRejectedValueOnce(
      new Error('queue unavailable'),
    );
    await expect(f.service.enqueue(f.application)).rejects.toThrow(
      'queue unavailable',
    );
    await expect(f.service.enqueue(f.application)).resolves.toMatchObject({
      status: 'PENDING',
    });
    expect(f.enqueueApplicationMatching).toHaveBeenCalledTimes(2);
  });

  it.each([
    MATCHING_BASELINE_PIPELINE_CODE,
    MATCHING_SEMANTIC_PIPELINE_CODE,
    MATCHING_HYBRID_PIPELINE_CODE,
  ])(
    'calculates %s from pinned parse and pipeline including inactive dependencies',
    async (code) => {
      const f = createService(code);
      await f.service.processApplicationMatching(f.run.publicId);
      expect(f.findByIdWithResult).toHaveBeenCalledWith(3n);
      expect(f.getSnapshot).toHaveBeenCalledWith(2n);
      expect(f.findLatestSucceededByResumeVersionId).not.toHaveBeenCalled();
      const expected = {
        application: f.application,
        requirements: f.requirements,
        parseRun: f.parse,
        pipeline: f.pipeline,
      };
      if (code === MATCHING_BASELINE_PIPELINE_CODE)
        expect(f.baselineCalculate).toHaveBeenCalledWith(expected);
      if (code === MATCHING_SEMANTIC_PIPELINE_CODE)
        expect(f.semanticCalculate).toHaveBeenCalledWith(
          expected,
          expect.any(AbortSignal),
        );
      if (code === MATCHING_HYBRID_PIPELINE_CODE) {
        expect(f.findPipelineByCodeAndType).toHaveBeenCalledWith(
          MATCHING_BASELINE_PIPELINE_CODE,
          'MATCHING',
        );
        expect(f.findPipelineByCodeAndType).toHaveBeenCalledWith(
          MATCHING_SEMANTIC_PIPELINE_CODE,
          'MATCHING',
        );
        expect(f.hybridCalculate).toHaveBeenCalledWith(
          {
            ...expected,
            baselinePipeline: expect.objectContaining({
              id: 11n,
              isActive: false,
            }),
            semanticPipeline: expect.objectContaining({
              id: 12n,
              isActive: false,
            }),
          },
          expect.any(AbortSignal),
        );
      }
      expect(f.persistSucceeded).toHaveBeenCalledWith(10n, token, persistence, {
        makeCurrent: code === MATCHING_HYBRID_PIPELINE_CODE,
      });
      expect(f.findByPublicId).not.toHaveBeenCalled();
    },
  );

  it('actually calculates on the next delivery after a retryable first attempt', async () => {
    const f = createService(MATCHING_SEMANTIC_PIPELINE_CODE);
    f.semanticCalculate.mockRejectedValueOnce(
      new AiClientError('AI_TIMEOUT', 'timeout'),
    );
    await expect(
      f.service.processApplicationMatching(f.run.publicId, {
        finalAttempt: false,
      }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT', retryable: true });
    expect(f.markRetryPending).toHaveBeenCalledWith(10n, token, {
      errorCode: 'AI_TIMEOUT',
      errorMessage: 'timeout',
    });
    expect(f.markFailed).not.toHaveBeenCalled();
    await f.service.processApplicationMatching(f.run.publicId, {
      finalAttempt: true,
    });
    expect(f.semanticCalculate).toHaveBeenCalledTimes(2);
    expect(f.persistSucceeded).toHaveBeenCalledTimes(1);
    await f.service.processApplicationMatching(f.run.publicId);
    expect(f.semanticCalculate).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, { finalAttempt: true }])(
    'terminalizes exhausted/default-final attempts %p',
    async (options) => {
      const f = createService(MATCHING_SEMANTIC_PIPELINE_CODE);
      f.semanticCalculate.mockRejectedValueOnce(
        new QueuedWorkloadError('AI_UNAVAILABLE', 'down', true),
      );
      await expect(
        f.service.processApplicationMatching(f.run.publicId, options),
      ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', retryable: false });
      expect(f.markFailed).toHaveBeenCalledWith(10n, token, {
        errorCode: 'AI_UNAVAILABLE',
        errorMessage: 'down',
      });
      expect(f.markRetryPending).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new BadRequestException('invalid'), 'MATCHING_INPUT_INVALID', false],
    [new NotFoundException('missing'), 'MATCHING_INPUT_NOT_FOUND', false],
    [new InternalServerErrorException('bad config'), 'MATCHING_FAILED', false],
    [
      new AiClientError('AI_INVALID_RESPONSE', 'bad response'),
      'AI_INVALID_RESPONSE',
      false,
    ],
    [new AiClientError('BUSY', 'busy', 429), 'BUSY', true],
    [new AiClientError('UPSTREAM', 'down', 503), 'UPSTREAM', true],
    [
      new QueuedWorkloadError('PINNED_FAILURE', 'bad', false),
      'PINNED_FAILURE',
      false,
    ],
    [new Error('unexpected'), 'MATCHING_FAILED', true],
  ] as const)('classifies failure %p', async (error, code, retryable) => {
    const f = createService();
    f.baselineCalculate.mockImplementationOnce(() => {
      throw error;
    });
    await expect(
      f.service.processApplicationMatching(f.run.publicId, {
        finalAttempt: false,
      }),
    ).rejects.toMatchObject({ code, retryable });
    expect(retryable ? f.markRetryPending : f.markFailed).toHaveBeenCalledTimes(
      1,
    );
    expect(f.persistSucceeded).not.toHaveBeenCalled();
  });

  it('does not steal a healthy processing duplicate and rejects a missing run', async () => {
    const f = createService();
    f.setStatus('PROCESSING');
    await f.service.processApplicationMatching(f.run.publicId);
    expect(f.baselineCalculate).not.toHaveBeenCalled();
    expect(f.markFailed).not.toHaveBeenCalled();
    f.findByPublicId.mockResolvedValueOnce(null as never);
    await expect(
      f.service.processApplicationMatching('Missing00001'),
    ).rejects.toMatchObject({
      code: 'APPLICATION_MATCH_RUN_NOT_FOUND',
      retryable: false,
    });
  });

  it.each(['application', 'requirements', 'parse'] as const)(
    'terminalizes missing %s input',
    async (missing) => {
      const f = createService();
      if (missing === 'application')
        f.findApplicationSource.mockResolvedValueOnce(null);
      if (missing === 'requirements') f.getSnapshot.mockResolvedValueOnce(null);
      if (missing === 'parse') f.findByIdWithResult.mockResolvedValueOnce(null);
      await expect(
        f.service.processApplicationMatching(f.run.publicId, {
          finalAttempt: false,
        }),
      ).rejects.toMatchObject({
        code: 'MATCHING_INPUT_NOT_FOUND',
        retryable: false,
      });
    },
  );

  it.each(['job', 'resume', 'parseStatus', 'pipelineType'] as const)(
    'rejects incompatible pinned %s',
    async (mismatch) => {
      const f = createService();
      if (mismatch === 'job') f.application.jobVersionId = 99n;
      if (mismatch === 'resume') f.parse.resumeVersionId = 99n;
      if (mismatch === 'parseStatus') f.parse.status = 'FAILED';
      if (mismatch === 'pipelineType') f.pipeline.pipelineType = 'OTHER';
      await expect(
        f.service.processApplicationMatching(f.run.publicId),
      ).rejects.toMatchObject({
        code: 'MATCHING_INPUT_INVALID',
        retryable: false,
      });
      expect(f.baselineCalculate).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    {},
    { sourcePipelines: {} },
    { sourcePipelines: { baseline: 3, semantic: 'x' } },
  ])('rejects malformed pinned hybrid dependencies %p', async (config) => {
    const f = createService(MATCHING_HYBRID_PIPELINE_CODE);
    f.pipeline.config = config;
    await expect(
      f.service.processApplicationMatching(f.run.publicId),
    ).rejects.toMatchObject({
      code: 'MATCHING_PIPELINE_CONFIG_INVALID',
      retryable: false,
    });
    expect(f.hybridCalculate).not.toHaveBeenCalled();
  });

  it('rejects a missing exact dependency instead of resolving an active replacement', async () => {
    const f = createService(MATCHING_HYBRID_PIPELINE_CODE);
    f.findPipelineByCodeAndType.mockResolvedValueOnce(null);
    await expect(
      f.service.processApplicationMatching(f.run.publicId),
    ).rejects.toMatchObject({
      code: 'MATCHING_PIPELINE_CONFIG_INVALID',
      retryable: false,
    });
  });

  it('retains unknown outer pipeline classification and terminalizes it', async () => {
    const f = createService('unsupported');
    await expect(
      f.service.processApplicationMatching(f.run.publicId),
    ).rejects.toMatchObject({
      code: 'APPLICATION_MATCH_PIPELINE_UNKNOWN',
      retryable: false,
    });
    expect(f.markFailed).toHaveBeenCalledTimes(1);
  });

  it('does not publish/retry/fail after heartbeat ownership is disproved', async () => {
    jest.useFakeTimers();
    const f = createService(MATCHING_SEMANTIC_PIPELINE_CODE);
    const calculation = Promise.withResolvers<ApplicationSemanticCalculation>();
    f.semanticCalculate.mockReturnValueOnce(calculation.promise);
    f.heartbeat.mockResolvedValueOnce(false);
    const processing = f.service.processApplicationMatching(f.run.publicId, {
      finalAttempt: false,
    });
    await jest.advanceTimersByTimeAsync(10_000);
    calculation.resolve({ persistence } as ApplicationSemanticCalculation);
    await processing;
    expect(f.persistSucceeded).not.toHaveBeenCalled();
    expect(f.markRetryPending).not.toHaveBeenCalled();
    expect(f.markFailed).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never overlaps heartbeats and stops scheduling after calculation completes', async () => {
    jest.useFakeTimers();
    const f = createService(MATCHING_SEMANTIC_PIPELINE_CODE);
    const calculation = Promise.withResolvers<ApplicationSemanticCalculation>();
    const heartbeat = Promise.withResolvers<boolean>();
    f.semanticCalculate.mockReturnValueOnce(calculation.promise);
    f.heartbeat.mockReturnValueOnce(heartbeat.promise);
    const processing = f.service.processApplicationMatching(f.run.publicId);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(f.heartbeat).toHaveBeenCalledTimes(1);
    calculation.resolve({ persistence } as ApplicationSemanticCalculation);
    await processing;
    heartbeat.resolve(true);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(f.heartbeat).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns quietly when a fenced final write loses ownership', async () => {
    const f = createService();
    f.baselineCalculate.mockImplementationOnce(() => {
      throw new Error('failure');
    });
    f.markRetryPending.mockResolvedValueOnce(false);
    await expect(
      f.service.processApplicationMatching(f.run.publicId, {
        finalAttempt: false,
      }),
    ).resolves.toBeUndefined();
    expect(f.markFailed).not.toHaveBeenCalled();
  });

  it('keeps ownership after a transient heartbeat error and publishes the fenced result', async () => {
    jest.useFakeTimers();
    const f = createService(MATCHING_SEMANTIC_PIPELINE_CODE);
    const calculation = Promise.withResolvers<ApplicationSemanticCalculation>();
    f.semanticCalculate.mockReturnValueOnce(calculation.promise);
    f.heartbeat.mockRejectedValueOnce(new Error('transient database error'));
    const processing = f.service.processApplicationMatching(f.run.publicId);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(f.heartbeat).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(f.heartbeat).toHaveBeenCalledTimes(2);
    calculation.resolve({ persistence } as ApplicationSemanticCalculation);
    await processing;
    expect(f.persistSucceeded).toHaveBeenCalledTimes(1);
    expect(f.markFailed).not.toHaveBeenCalled();
  });

  it('creates initial hybrid runs per missing application and isolates failures', async () => {
    const f = createService();
    const targets = [
      { id: 1n, jobVersionId: 2n, resumeVersionId: 5n },
      { id: 7n, jobVersionId: 8n, resumeVersionId: 9n },
    ];
    f.findApplicationsMissingHybridRun.mockResolvedValueOnce(targets);
    f.createOrReusePending.mockRejectedValueOnce(
      new Error('database unavailable'),
    );
    await expect(f.service.enqueueMissingHybridRuns(200)).resolves.toBe(1);
    expect(f.findApplicationsMissingHybridRun).toHaveBeenCalledWith(200);
    expect(f.createOrReusePending).toHaveBeenCalledTimes(2);
    expect(f.createOrReusePending).toHaveBeenLastCalledWith(
      expect.objectContaining({ applicationId: 7n, jobVersionId: 8n }),
    );
    expect(f.enqueueApplicationMatching).toHaveBeenCalledTimes(1);
  });

  it('re-bases applications whose pin is unusable during the reconcile scan, without duplicates', async () => {
    const f = createService();
    const missing = { id: 1n, jobVersionId: 2n, resumeVersionId: 5n };
    f.findApplicationsMissingHybridRun.mockResolvedValueOnce([missing]);
    f.findApplicationsNeedingSnapshotRepin.mockResolvedValueOnce([
      missing,
      { id: 7n, jobVersionId: 8n, resumeVersionId: 9n },
    ]);
    await expect(f.service.enqueueMissingHybridRuns(200)).resolves.toBe(2);
    expect(f.findApplicationsNeedingSnapshotRepin).toHaveBeenCalledWith(200);
    expect(f.createOrReusePending).toHaveBeenCalledTimes(2);
  });

  it('repairs current pointers from existing runs and isolates per-application failures', async () => {
    const f = createService();
    f.findApplicationsNeedingCurrentRepair.mockResolvedValueOnce([1n, 7n, 9n]);
    f.repairCurrent
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce(false);
    await expect(f.service.repairCurrentMatchRuns(200)).resolves.toBe(1);
    expect(f.findApplicationsNeedingCurrentRepair).toHaveBeenCalledWith(200);
    expect(f.repairCurrent.mock.calls).toEqual([[1n], [7n], [9n]]);
    // Only the repaired application is announced; nothing is enqueued.
    expect(f.findApplicationPublicId).toHaveBeenCalledTimes(1);
    expect(f.createOrReusePending).not.toHaveBeenCalled();
    expect(f.enqueueApplicationMatching).not.toHaveBeenCalled();
  });

  it('re-bases only applications of the parsed CV after a successful parse and ignores failed runs', async () => {
    const f = createService();
    f.findApplicationsNeedingSnapshotRepin.mockResolvedValueOnce([
      { id: 7n, jobVersionId: 8n, resumeVersionId: 5n },
    ]);
    await expect(
      f.service.enqueueForParsedResume('ParseRun0001'),
    ).resolves.toBe(1);
    expect(f.findApplicationsNeedingSnapshotRepin).toHaveBeenCalledWith(
      200,
      5n,
    );
    f.findByPublicIdWithPipeline.mockResolvedValueOnce({
      id: 3n,
      resumeVersionId: 5n,
      status: 'FAILED',
    });
    await expect(
      f.service.enqueueForParsedResume('ParseRun0001'),
    ).resolves.toBe(0);
    expect(f.findApplicationsNeedingSnapshotRepin).toHaveBeenCalledTimes(1);
  });

  it('adopts the latest analysis explicitly and enqueues matching, or does nothing when nothing is newer', async () => {
    const f = createService();
    f.resolveSnapshotParseRunId.mockResolvedValueOnce(9n);
    await expect(
      f.service.adoptLatestParseRun(f.application),
    ).resolves.toMatchObject({ publicId: f.run.publicId });
    expect(f.adoptLatestProfiledParseRun).toHaveBeenCalledWith(1n);
    expect(f.createOrReusePending).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeParseRunId: 9n }),
    );
    f.adoptLatestProfiledParseRun.mockResolvedValueOnce(null);
    f.createOrReusePending.mockClear();
    await expect(
      f.service.adoptLatestParseRun(f.application),
    ).resolves.toBeNull();
    expect(f.createOrReusePending).not.toHaveBeenCalled();
  });

  it('never promotes baseline or semantic work as the current result', async () => {
    for (const code of [
      MATCHING_BASELINE_PIPELINE_CODE,
      MATCHING_SEMANTIC_PIPELINE_CODE,
    ]) {
      const f = createService(code);
      await f.service.processApplicationMatching(f.run.publicId);
      expect(f.persistSucceeded).toHaveBeenCalledWith(10n, token, persistence, {
        makeCurrent: false,
      });
    }
  });

  it('hints matching once the PENDING run exists, even if queue publication then fails, and not for reused runs', async () => {
    const f = createService();
    f.enqueueApplicationMatching.mockRejectedValueOnce(new Error('queue down'));
    await expect(f.service.enqueue(f.application)).rejects.toThrow(
      'queue down',
    );
    expect(f.realtime.applicationChanged).toHaveBeenCalledTimes(1);
    expect(f.realtime.applicationChanged).toHaveBeenCalledWith(
      'Applicat0001',
      'matching',
    );

    const reused = createService();
    reused.setStatus('SUCCEEDED');
    await reused.service.enqueue(reused.application);
    expect(reused.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('hints processing and then success only after the fenced write persisted', async () => {
    const f = createService();
    await f.service.processApplicationMatching(f.run.publicId);
    expect(f.realtime.applicationChanged.mock.calls).toEqual([
      ['Applicat0001', 'matching'],
      ['Applicat0001', 'matching'],
    ]);
    expect(
      f.realtime.applicationChanged.mock.invocationCallOrder[1],
    ).toBeGreaterThan(f.persistSucceeded.mock.invocationCallOrder[0]!);
  });

  it('does not hint success when the fenced final write lost ownership', async () => {
    const f = createService();
    f.persistSucceeded.mockResolvedValueOnce(false);
    await f.service.processApplicationMatching(f.run.publicId);
    // Only the processing hint from this worker's own claim.
    expect(f.realtime.applicationChanged).toHaveBeenCalledTimes(1);
  });

  it('does not hint when the run was not claimed', async () => {
    const f = createService();
    f.setStatus('PROCESSING');
    await f.service.processApplicationMatching(f.run.publicId);
    expect(f.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('hints a retry or failure only when this worker still owned the run', async () => {
    const owned = createService();
    owned.baselineCalculate.mockImplementationOnce(() => {
      throw new Error('failure');
    });
    await expect(
      owned.service.processApplicationMatching(owned.run.publicId, {
        finalAttempt: false,
      }),
    ).rejects.toMatchObject({ retryable: true });
    expect(owned.realtime.applicationChanged).toHaveBeenCalledTimes(2);

    const lost = createService();
    lost.baselineCalculate.mockImplementationOnce(() => {
      throw new Error('failure');
    });
    lost.markRetryPending.mockResolvedValueOnce(false);
    await lost.service.processApplicationMatching(lost.run.publicId, {
      finalAttempt: false,
    });
    expect(lost.realtime.applicationChanged).toHaveBeenCalledTimes(1);
  });

  it('announces an adopted analysis even when matching cannot be enqueued, and nothing when nothing is newer', async () => {
    const f = createService();
    f.enqueueApplicationMatching.mockRejectedValueOnce(new Error('queue down'));
    await expect(f.service.adoptLatestParseRun(f.application)).rejects.toThrow(
      'queue down',
    );
    expect(f.realtime.applicationChanged.mock.calls).toEqual([
      ['Applicat0001', 'resume-analysis'],
      ['Applicat0001', 'matching'],
    ]);

    const none = createService();
    none.adoptLatestProfiledParseRun.mockResolvedValueOnce(null);
    await expect(
      none.service.adoptLatestParseRun(none.application),
    ).resolves.toBeNull();
    expect(none.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('keeps processing when the application lookup for a hint fails', async () => {
    const f = createService();
    f.findApplicationPublicId.mockRejectedValue(new Error('db blip'));
    await expect(
      f.service.processApplicationMatching(f.run.publicId),
    ).resolves.toBeUndefined();
    expect(f.persistSucceeded).toHaveBeenCalledTimes(1);
    expect(f.markFailed).not.toHaveBeenCalled();
    expect(f.realtime.applicationChanged).not.toHaveBeenCalled();
  });
});
