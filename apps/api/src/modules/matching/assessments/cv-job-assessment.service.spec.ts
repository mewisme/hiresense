import 'reflect-metadata';
import { describe, expect, it, jest } from '@jest/globals';
import type {
  RecommendationLlmProfile,
  RecommendationPairAssessmentResponse,
} from '@hiresense/types';
import type { ConfigService } from '@nestjs/config';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import type { AsyncJobQueueService } from '../../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../../infrastructure/queue/queued-workload.error';
import type { DomainRealtimePublisher } from '../../../infrastructure/realtime/domain-realtime.publisher';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { JobVersionsRepository } from '../../jobs/repositories/job-versions.repository';
import type { CandidateJobRecommendationRunsRepository } from '../../recommendations/candidate-job-recommendation-runs.repository';
import {
  recommendationAssessmentKey,
  type RecommendationAssessmentService,
} from '../../recommendations/recommendation-assessment.service';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  buildResumeRecommendationEvidence,
} from '../../recommendations/recommendation-evidence';
import type { CvJobAssessmentRunsRepository } from './cv-job-assessment-runs.repository';
import {
  CvJobAssessmentService,
  type CvJobAssessmentInput,
  type CvJobAssessmentRun,
} from './cv-job-assessment.service';

const profile = (revision = 'a'.repeat(64)): RecommendationLlmProfile => ({
  provider: 'remote',
  model: 'gpt-test',
  revision,
  device: 'api',
  dtype: 'none',
  configHash: 'b'.repeat(64),
  promptVersion: 'recommendation-pair-v8',
  schemaVersion: '1',
  maxContextLength: 32768,
  maxNewTokens: 4096,
  temperature: 0,
});

function makeInput(
  expectedProfile = profile(),
  overrides: Partial<CvJobAssessmentInput> = {},
): CvJobAssessmentInput {
  const resumeEvidence = buildResumeRecommendationEvidence({
    rawText:
      'Senior Frontend Engineer\nBuilt React dashboards for logistics teams.\nOwned the model deployment pipeline.',
    rawOutput: null,
  });
  const jobEvidence = buildJobRecommendationEvidence({
    title: 'Frontend Engineer',
    summary: null,
    description: 'Build React user interfaces for our product.',
    responsibilities: 'Deliver React features.',
    requirements: 'Experience with React.',
  });
  return {
    candidateProfileId: 1n,
    resumeId: 2n,
    resumeVersionId: 3n,
    resumeParseRunId: 4n,
    jobVersionId: 5n,
    request: buildRecommendationPairRequest(
      'Parse0000001',
      'JobVer000001',
      resumeEvidence,
      jobEvidence,
    ),
    resumeEvidence,
    jobEvidence,
    expectedProfile,
    ...overrides,
  };
}

function assessmentFor(
  input: CvJobAssessmentInput,
  assessedProfile = input.expectedProfile,
): RecommendationPairAssessmentResponse {
  return {
    version: '1',
    resumeParseRunId: input.request.resumeParseRunId,
    jobVersionId: input.request.jobVersionId,
    inputHash: input.request.inputHash,
    profile: assessedProfile,
    role: { status: 'DIRECT', citations: [] },
    responsibilities: { status: 'UNKNOWN', citations: [] },
    domain: { status: 'UNKNOWN', citations: [] },
    requirements: [],
    context: {
      omittedResumeUnits: 0,
      omittedJobUnits: 0,
      omittedRequirements: 0,
      selectedResumeUnitIds: [],
      selectedJobUnitIds: [],
      selectedRequirementIds: [],
    },
    warnings: [],
  };
}

type Row = CvJobAssessmentRun & { claimToken: string | null };

/** In-memory repository with the same conditional-claim semantics as the SQL one. */
function fakeRuns() {
  const rows: Row[] = [];
  const recoveries = new Map<bigint, number>();
  let nextId = 1n;
  const byId = (id: bigint) => rows.find((row) => row.id === id) ?? null;
  const fenced = (id: bigint, token: string) => {
    const row = byId(id);
    return row?.status === 'PROCESSING' && row.claimToken === token
      ? row
      : null;
  };
  const repo = {
    rows,
    createOrFind: jest.fn(async (input: Record<string, any>) => {
      const found = rows.find(
        (row) =>
          row.candidateProfileId === input.candidateProfileId &&
          row.assessmentKey === input.assessmentKey,
      );
      if (found) return found;
      const row = {
        ...input,
        id: nextId,
        publicId: `Assess${String(nextId).padStart(6, '0')}`,
        assessment: null,
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
        createdAt: new Date(),
        errorCode: null,
        errorMessage: null,
        resumeVersion: { publicId: 'ResumeVer0001' },
        resumeParseRun: { publicId: 'Parse0000001' },
        jobVersion: { publicId: 'JobVer000001' },
      } as unknown as Row;
      nextId += 1n;
      rows.push(row);
      return row;
    }),
    findById: jest.fn(async (id: bigint) => byId(id)),
    findByPublicId: jest.fn(
      async (publicId: string) =>
        rows.find((row) => row.publicId === publicId) ?? null,
    ),
    findOwnedByKey: jest.fn(
      async (candidateProfileId: bigint, key: string) =>
        rows.find(
          (row) =>
            row.candidateProfileId === candidateProfileId &&
            row.assessmentKey === key,
        ) ?? null,
    ),
    claim: jest.fn(async (where: { id?: bigint; publicId?: string }) => {
      const row = rows.find(
        (entry) =>
          (where.id === undefined || entry.id === where.id) &&
          (where.publicId === undefined || entry.publicId === where.publicId),
      );
      if (!row || row.status !== 'PENDING') return null;
      row.status = 'PROCESSING';
      row.claimToken = `token-${Math.random()}`;
      row.startedAt = new Date();
      return { ...row } as Row & { claimToken: string };
    }),
    heartbeat: jest.fn(
      async (id: bigint, token: string) => !!fenced(id, token),
    ),
    markSucceeded: jest.fn(
      async (id: bigint, token: string, value: unknown) => {
        const row = fenced(id, token);
        if (!row) return false;
        row.status = 'SUCCEEDED';
        row.assessment = value as never;
        row.claimToken = null;
        row.completedAt = new Date();
        return true;
      },
    ),
    markSucceededFromCheckpoint: jest.fn(async (id: bigint, value: unknown) => {
      const row = byId(id);
      if (row?.status !== 'PENDING') return false;
      row.status = 'SUCCEEDED';
      row.assessment = value as never;
      row.completedAt = new Date();
      return true;
    }),
    markFailed: jest.fn(
      async (
        id: bigint,
        token: string,
        input: { errorCode: string; errorMessage: string },
      ) => {
        const row = fenced(id, token);
        if (!row) return false;
        row.status = 'FAILED';
        row.claimToken = null;
        row.errorCode = input.errorCode;
        row.completedAt = new Date();
        return true;
      },
    ),
    markRetryPending: jest.fn(
      async (
        id: bigint,
        token: string,
        input: { errorCode: string; errorMessage: string },
      ) => {
        const row = fenced(id, token);
        if (!row) return false;
        row.status = 'PENDING';
        row.claimToken = null;
        row.errorCode = input.errorCode;
        return true;
      },
    ),
    requeueFailed: jest.fn(async (id: bigint) => {
      const row = byId(id);
      if (row?.status !== 'FAILED') return false;
      row.status = 'PENDING';
      row.completedAt = null;
      return true;
    }),
    getRecoveryState: jest.fn(async (id: bigint) => ({
      attempts: recoveries.get(id) ?? 0,
      gaveUp: false,
    })),
    recordRetryAttempt: jest.fn(async (id: bigint, attempts: number) => {
      recoveries.set(id, attempts);
    }),
  };
  return repo;
}

function setup(options: { maxAttempts?: number } = {}) {
  const runs = fakeRuns();
  const engine = {
    getProfile: jest.fn(async () => ({
      state: 'READY',
      configuredFingerprint: 'c'.repeat(64),
      profile: profile(),
    })),
    validateInputSources: jest.fn(),
    assess: jest.fn(async (request: { inputHash: string }) => {
      const input = makeInput();
      const assessment = assessmentFor(input);
      return {
        assessment,
        relevance: 'DIRECT_RELEVANCE',
        assessmentKey: recommendationAssessmentKey(
          request.inputHash,
          assessment.profile,
        ),
      };
    }),
    validate: jest.fn((value: unknown, request: { inputHash: string }) => {
      const assessment = value as RecommendationPairAssessmentResponse;
      return {
        assessment,
        relevance: 'DIRECT_RELEVANCE',
        assessmentKey: recommendationAssessmentKey(
          request.inputHash,
          assessment.profile,
        ),
      };
    }),
  };
  const checkpoints = {
    findSuccessfulAssessment: jest.fn(
      async () =>
        null as null | {
          assessment: unknown;
        },
    ),
  };
  const queue = { enqueueCvJobAssessment: jest.fn(async () => undefined) };
  const realtime = { cvJobAssessmentChanged: jest.fn(async () => undefined) };
  const service = new CvJobAssessmentService(
    runs as unknown as CvJobAssessmentRunsRepository,
    engine as unknown as RecommendationAssessmentService,
    checkpoints as unknown as CandidateJobRecommendationRunsRepository,
    {} as JobVersionsRepository,
    {} as PrismaService,
    queue as unknown as AsyncJobQueueService,
    realtime as unknown as DomainRealtimePublisher,
    {
      get: (key: string) =>
        key === 'queue.recovery'
          ? { maxAttempts: options.maxAttempts ?? 2 }
          : 30_000,
    } as unknown as ConfigService,
  );
  return { service, runs, engine, checkpoints, queue, realtime };
}

describe('CvJobAssessmentService', () => {
  it('shares one run per pair identity and splits on a different model profile', async () => {
    const { service, runs } = setup();
    const first = await service.prepare(makeInput());
    const second = await service.prepare(makeInput());
    expect(second.id).toBe(first.id);
    expect(runs.rows).toHaveLength(1);
    const other = await service.prepare(makeInput(profile('f'.repeat(64))));
    expect(other.id).not.toBe(first.id);
    // Renaming a CV does not change the pair identity: only sources and model do.
    expect(first.assessmentKey).toBe(
      recommendationAssessmentKey(first.inputHash, profile()),
    );
  });

  it('runs one engine assessment for concurrent consumers; the contender is retryable busy', async () => {
    const { service, engine } = setup();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const original = engine.assess.getMockImplementation()!;
    engine.assess.mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    const input = makeInput();
    const winner = service.getOrAssess(input, { finalAttempt: false });
    await new Promise((resolve) => setImmediate(resolve));
    await expect(
      service.getOrAssess(input, { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'LLM_BUSY' });
    release();
    const result = await winner;
    expect(result.run.status).toBe('SUCCEEDED');
    // A later reader gets the cache: no second generation.
    const cached = await service.getOrAssess(input, { finalAttempt: false });
    expect(cached.run.id).toBe(result.run.id);
    expect(engine.assess).toHaveBeenCalledTimes(1);
  });

  it('refuses to publish a result produced by another model profile', async () => {
    const { service, engine, runs } = setup();
    engine.assess.mockImplementation(async (request: { inputHash: string }) => {
      const input = makeInput();
      const assessment = assessmentFor(input, profile('9'.repeat(64)));
      return {
        assessment,
        relevance: 'DIRECT_RELEVANCE',
        assessmentKey: recommendationAssessmentKey(
          request.inputHash,
          assessment.profile,
        ),
      };
    });
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'RECOMMENDATION_LLM_PROFILE_CHANGED' });
    expect(runs.rows[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'RECOMMENDATION_LLM_PROFILE_CHANGED',
      assessment: null,
    });
  });

  it('does not write or attach after losing the claim to a stale reset', async () => {
    const { service, engine, runs } = setup();
    engine.assess.mockImplementation(async (request: { inputHash: string }) => {
      // The reconciler reset the run and another worker re-claimed it mid-flight.
      const row = runs.rows[0]!;
      row.status = 'PROCESSING';
      row.claimToken = 'someone-else';
      const input = makeInput();
      const assessment = assessmentFor(input);
      return {
        assessment,
        relevance: 'DIRECT_RELEVANCE',
        assessmentKey: recommendationAssessmentKey(
          request.inputHash,
          assessment.profile,
        ),
      };
    });
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'LLM_BUSY' });
    expect(runs.rows[0]).toMatchObject({
      status: 'PROCESSING',
      claimToken: 'someone-else',
      assessment: null,
    });
  });

  it('keeps transient failures retryable until the final attempt, then fails the run', async () => {
    const { service, engine, runs } = setup();
    engine.assess.mockRejectedValue(new AiClientError('LLM_TIMEOUT', 'slow'));
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'LLM_TIMEOUT' });
    expect(runs.rows[0]).toMatchObject({
      status: 'PENDING',
      errorCode: 'LLM_TIMEOUT',
    });
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: true }),
    ).rejects.toMatchObject({ code: 'LLM_TIMEOUT' });
    expect(runs.rows[0]).toMatchObject({ status: 'FAILED' });
    expect(runs.rows[0]!.errorMessage ?? '').not.toContain('slow');
  });

  it('never retries invalid evidence/output automatically', async () => {
    const { service, engine, runs } = setup();
    engine.assess.mockRejectedValue(
      new AiClientError('PAIR_ASSESSMENT_INVALID_EVIDENCE', 'bad quote'),
    );
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'PAIR_ASSESSMENT_INVALID_EVIDENCE' });
    expect(runs.rows[0]).toMatchObject({ status: 'FAILED' });
    engine.assess.mockClear();
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: false }),
    ).rejects.toMatchObject({ code: 'PAIR_ASSESSMENT_INVALID_EVIDENCE' });
    expect(engine.assess).not.toHaveBeenCalled();
    expect(await service.canRetry(runs.rows[0]!)).toBe(false);
  });

  it('imports only a validated historical checkpoint and otherwise stays pending', async () => {
    const valid = setup();
    const input = makeInput();
    valid.checkpoints.findSuccessfulAssessment.mockResolvedValue({
      assessment: assessmentFor(input),
    });
    const run = await valid.service.prepare(input);
    expect(run.status).toBe('SUCCEEDED');
    expect(valid.engine.assess).not.toHaveBeenCalled();

    const invalid = setup();
    invalid.checkpoints.findSuccessfulAssessment.mockResolvedValue({
      assessment: assessmentFor(input),
    });
    invalid.engine.validate.mockImplementation(() => {
      throw new AiClientError('PAIR_ASSESSMENT_INVALID_EVIDENCE', 'bad');
    });
    expect((await invalid.service.prepare(input)).status).toBe('PENDING');

    const foreignModel = setup();
    foreignModel.checkpoints.findSuccessfulAssessment.mockResolvedValue({
      assessment: assessmentFor(input, profile('7'.repeat(64))),
    });
    expect((await foreignModel.service.prepare(input)).status).toBe('PENDING');
  });

  it('fails closed when a stored success no longer validates', async () => {
    const { service, engine } = setup();
    const result = await service.getOrAssess(makeInput(), {
      finalAttempt: false,
    });
    engine.validate.mockImplementation(() => {
      throw new AiClientError('PAIR_ASSESSMENT_INVALID_EVIDENCE', 'bad');
    });
    expect(() => service.readValidated(result.run)).toThrow();
    await expect(service.getCached(makeInput())).resolves.toBeNull();
  });

  it('processes a queued run with fenced writes and classifies failures', async () => {
    const { service, engine, runs, realtime } = setup();
    const run = await service.prepare(makeInput());
    await service.processQueuedRun(run.publicId, { finalAttempt: false });
    expect(runs.rows[0]!.status).toBe('SUCCEEDED');
    expect(realtime.cvJobAssessmentChanged).toHaveBeenCalledWith(run.publicId);
    // A finished run is a no-op for a duplicate job.
    engine.assess.mockClear();
    await service.processQueuedRun(run.publicId, { finalAttempt: false });
    expect(engine.assess).not.toHaveBeenCalled();
    await expect(
      service.processQueuedRun('Missing00001', { finalAttempt: false }),
    ).rejects.toMatchObject({ retryable: false });

    const failing = setup();
    failing.engine.assess.mockRejectedValue(
      new AiClientError('LLM_BUSY', 'busy', 429),
    );
    const pending = await failing.service.prepare(makeInput());
    await expect(
      failing.service.processQueuedRun(pending.publicId, {
        finalAttempt: false,
      }),
    ).rejects.toMatchObject({ code: 'LLM_BUSY', retryable: true });
    expect(failing.runs.rows[0]!.status).toBe('PENDING');
    await expect(
      failing.service.processQueuedRun(pending.publicId, {
        finalAttempt: true,
      }),
    ).rejects.toBeInstanceOf(QueuedWorkloadError);
    expect(failing.runs.rows[0]!.status).toBe('FAILED');
  });

  it('bounds explicit retries by the recovery attempt cap', async () => {
    const { service, runs, engine } = setup({ maxAttempts: 2 });
    engine.assess.mockRejectedValue(new AiClientError('LLM_TIMEOUT', 'slow'));
    await expect(
      service.getOrAssess(makeInput(), { finalAttempt: true }),
    ).rejects.toBeDefined();
    const failed = runs.rows[0]!;
    expect(await service.canRetry(failed)).toBe(true);
    const first = await service.requestRetry(failed);
    expect(first.status).toBe('PENDING');
    failed.status = 'FAILED';
    const second = await service.requestRetry(failed);
    expect(second.status).toBe('PENDING');
    failed.status = 'FAILED';
    expect(await service.canRetry(failed)).toBe(false);
    expect((await service.requestRetry(failed)).status).toBe('FAILED');
  });

  it('leaves a durable PENDING run when the queue publish fails', async () => {
    const { service, queue, runs } = setup();
    const run = await service.prepare(makeInput());
    queue.enqueueCvJobAssessment.mockRejectedValue(new Error('redis down'));
    await expect(service.ensureQueued(run)).resolves.toBeUndefined();
    expect(runs.rows[0]!.status).toBe('PENDING');
    queue.enqueueCvJobAssessment.mockClear();
    await service.ensureQueued({ ...run, status: 'SUCCEEDED' });
    expect(queue.enqueueCvJobAssessment).not.toHaveBeenCalled();
  });

  it('reports no input when no concrete model profile is ready', async () => {
    const { service, engine } = setup();
    engine.getProfile.mockResolvedValue({
      state: 'LOADING',
      configuredFingerprint: 'c'.repeat(64),
      profile: null as never,
    });
    const prisma = {
      resumeParseRun: {
        findFirst: jest.fn(async () => ({
          publicId: 'Parse0000001',
          rawText: 'Frontend engineer. Built React dashboards.',
          rawOutput: null,
        })),
      },
    };
    const jobVersions = {
      findFrozenRecommendationCorpusPage: jest.fn(async () => [
        {
          id: 5n,
          publicId: 'JobVer000001',
          title: 'Frontend Engineer',
          summary: null,
          description: 'Build React user interfaces.',
          responsibilities: null,
          requirements: 'React',
        },
      ]),
      findSuccessfulRecommendationIntelligence: jest.fn(async () => []),
    };
    const gateway = new CvJobAssessmentService(
      fakeRuns() as unknown as CvJobAssessmentRunsRepository,
      engine as unknown as RecommendationAssessmentService,
      {} as CandidateJobRecommendationRunsRepository,
      jobVersions as unknown as JobVersionsRepository,
      prisma as unknown as PrismaService,
      {} as AsyncJobQueueService,
      {} as DomainRealtimePublisher,
      { get: () => 30_000 } as unknown as ConfigService,
    );
    const refs = {
      candidateProfileId: 1n,
      resumeId: 2n,
      resumeVersionId: 3n,
      resumeParseRunId: 4n,
      jobVersionId: 5n,
    };
    await expect(
      gateway.resolveInput(refs, { initializeProfile: true }),
    ).resolves.toBeNull();
    expect(engine.getProfile).toHaveBeenCalledWith(undefined, true);
    engine.getProfile.mockResolvedValue({
      state: 'READY',
      configuredFingerprint: 'c'.repeat(64),
      profile: profile(),
    });
    const resolved = await gateway.resolveInput(refs, {
      initializeProfile: false,
    });
    expect(resolved?.request.resumeParseRunId).toBe('Parse0000001');
    expect(resolved?.request.jobVersionId).toBe('JobVer000001');
  });
});
