import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, jest } from '@jest/globals';
import { joinLines } from '../../common/utils/lines';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { JobIntelligenceExtractorService } from './job-intelligence-extractor.service';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import type { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { SkillDictionaryService } from '../skills/skill-dictionary.service';
import { JobIntelligenceService } from './job-intelligence.service';
import { CompanyAccessService } from '../companies/company-access.service';
import type { CompanyActor } from '../companies/company-access.service';
import type {
  CompaniesRepository,
  CompanyForAccess,
} from '../companies/repositories/companies.repository';
import type { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import type { JobVersionsRepository } from './repositories/job-versions.repository';
import type { JobsRepository } from './repositories/jobs.repository';

const companyId = 'Company00001';
const userId = 2n;
const actor: CompanyActor = { id: userId, roles: ['RECRUITER'] };
const adminActor: CompanyActor = { id: 3n, roles: ['ADMIN'] };
const jobId = 'Job000000001';
const jobVersionId = 'Version000001';
const pipelineId = 30n;
const skillId = 'Skill0000001';
const CLAIM_TOKEN = '22222222-2222-4222-8222-222222222222';
const STALE_CUTOFF = new Date('2026-01-01T00:00:00.000Z');

const source = {
  id: 20n,
  publicId: jobVersionId,
  jobId: 10n,
  title: 'Backend Engineer',
  summary: 'Build reliable services.',
  description: 'Develop backend systems.',
  responsibilities: 'Build APIs.',
  requirements: ['Must have TypeScript.'],
};
const pipeline = {
  id: pipelineId,
  publicId: 'Pipeline0001',
  code: 'job-intelligence-v1.1',
  pipelineType: 'JOB_PARSER',
  semanticVersion: '1.1.0',
  codeRevision: null,
  config: {},
  isActive: true,
  createdAt: new Date('2026-09-12T00:00:00.000Z'),
};
const dictionary = {
  skills: [{ id: skillId, name: 'TypeScript', normalizedName: 'typescript' }],
  aliases: [],
  canonicalById: new Map([
    [
      skillId,
      { id: skillId, name: 'TypeScript', normalizedName: 'typescript' },
    ],
  ]),
};
const intelligence = {
  version: '1' as const,
  detectedLanguage: 'en',
  skills: [
    {
      skillId,
      matchedText: 'TypeScript',
      priority: 'REQUIRED' as const,
      evidence: {
        sourceField: 'REQUIREMENTS' as const,
        text: 'Must have TypeScript.',
      },
      confidence: 1,
    },
  ],
  softSkills: [],
  experience: null,
  education: null,
  textRequirements: [],
  warnings: [],
};

function hashJson(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function sourceSnapshot(overrides: Partial<typeof source> = {}) {
  const value = { ...source, ...overrides };
  return {
    title: value.title,
    summary: value.summary,
    description: value.description,
    responsibilities: value.responsibilities,
    requirements: joinLines(value.requirements),
  };
}

function dictionaryHash(value = dictionary) {
  return hashJson({
    skills: [...value.skills].sort((a, b) => a.id.localeCompare(b.id)),
    aliases: [...value.aliases].sort((a, b) =>
      `${a.skillId}\u0000${a.alias}`.localeCompare(
        `${b.skillId}\u0000${b.alias}`,
      ),
    ),
  });
}

function run(overrides: Record<string, unknown> = {}) {
  return {
    id: 50n,
    publicId: 'IntelRun0001',
    jobVersionId: 20n,
    pipelineVersionId: pipelineId,
    requestedByUserId: userId,
    status: 'SUCCEEDED',
    sourceSnapshot: sourceSnapshot(),
    sourceHash: hashJson(sourceSnapshot()),
    dictionaryHash: dictionaryHash(),
    rawOutput: intelligence,
    detectedLanguage: 'en',
    warnings: [],
    startedAt: new Date('2026-09-12T00:01:00.000Z'),
    completedAt: new Date('2026-09-12T00:01:01.000Z'),
    errorCode: null,
    errorMessage: null,
    createdAt: new Date('2026-09-12T00:01:00.000Z'),
    pipelineVersion: pipeline,
    ...overrides,
  };
}

function createService(
  options: {
    latest?: ReturnType<typeof run> | null;
    source?: typeof source;
    dictionary?: typeof dictionary;
    role?: string;
    hasMembership?: boolean;
    memberUserId?: bigint;
    heartbeatMs?: number;
  } = {},
) {
  const tx = {};
  const transaction = jest.fn(
    async (callback: (client: object) => Promise<unknown>) => callback(tx),
  );
  const findForAccess = jest.fn<CompaniesRepository['findForAccess']>();
  findForAccess.mockResolvedValue({
    id: 1n,
    publicId: companyId,
    status: 'ACTIVE',
    deletedAt: null,
    industries: [],
    memberships:
      options.hasMembership === false
        ? []
        : [
            {
              userId: options.memberUserId ?? userId,
              status: 'ACTIVE',
              role: options.role ?? 'RECRUITER',
            },
          ],
  } as unknown as CompanyForAccess);
  const lockActiveOwnedByPublicId = jest.fn(async () => true);
  const findActiveOwnedByPublicId = jest.fn(async () => ({
    id: 10n,
    publicId: jobId,
    companyId: 1n,
  }));
  const findByJobAndPublicId = jest.fn(async () => options.source ?? source);
  const findById = jest.fn(async () => options.source ?? source);
  const findActiveByCodeAndType = jest.fn(async () => pipeline);
  const prepareDictionary = jest.fn(
    async () => options.dictionary ?? dictionary,
  );
  const findLatestByJobVersionAndPipeline = jest.fn(
    async () => options.latest ?? null,
  );
  const findLatestByJobVersionId = jest.fn(async () => options.latest ?? null);
  const create = jest.fn(async (input: Record<string, unknown>) =>
    run({
      ...input,
      status: 'PENDING',
      rawOutput: null,
      detectedLanguage: null,
      warnings: null,
      startedAt: null,
      completedAt: null,
    }),
  );
  const claim = jest.fn<(publicId: string) => Promise<unknown>>(async () => ({
    id: 50n,
    publicId: 'IntelRun0001',
    claimToken: CLAIM_TOKEN,
    startedAt: new Date(),
  }));
  const heartbeat = jest.fn<(id: bigint, token: string) => Promise<boolean>>(
    async () => true,
  );
  const markSucceeded = jest.fn(async () => true);
  const markFailed = jest.fn(async () => true);
  const markFailedUnclaimed = jest.fn(async () => true);
  const markStaleFailed = jest.fn(async () => true);
  const markRetryPending = jest.fn(async () => true);
  let createdRun: ReturnType<typeof run> | null = null;
  create.mockImplementation(async (input: Record<string, unknown>) => {
    createdRun = run({
      ...input,
      status: 'PENDING',
      rawOutput: null,
      detectedLanguage: null,
      warnings: null,
      startedAt: null,
      completedAt: null,
    });
    return createdRun;
  });
  const findByIdWithPipeline = jest.fn(
    async () => options.latest ?? createdRun ?? run(),
  );
  const findByPublicIdWithPipeline = jest.fn(
    async () => options.latest ?? createdRun ?? run(),
  );
  const extractJobIntelligence = jest.fn(() => intelligence);
  const enqueueJobIntelligence = jest.fn(async () => undefined);
  const isStale = jest.fn(() => false);
  const staleFailure = jest.fn(() => ({
    code: 'AI_RUN_STALE',
    message: 'AI run exceeded the recovery threshold',
  }));

  const realtime = { jobIntelligenceChanged: jest.fn(async () => undefined) };
  const service = new JobIntelligenceService(
    { $transaction: transaction } as unknown as PrismaService,
    {
      extract: extractJobIntelligence,
    } as unknown as JobIntelligenceExtractorService,
    {
      isStale,
      staleFailure,
      staleCutoff: () => STALE_CUTOFF,
      heartbeatIntervalMs: () => options.heartbeatMs ?? 30_000,
    } as unknown as AiRunPolicyService,
    { enqueueJobIntelligence } as unknown as AsyncJobQueueService,
    { findActiveByCodeAndType } as unknown as AiPipelineVersionsRepository,
    { prepare: prepareDictionary } as unknown as SkillDictionaryService,
    {
      lockActiveOwnedByPublicId,
      findActiveOwnedByPublicId,
    } as unknown as JobsRepository,
    { findByJobAndPublicId, findById } as unknown as JobVersionsRepository,
    new CompanyAccessService({
      findForAccess,
    } as unknown as CompaniesRepository),
    {
      findLatestByJobVersionAndPipeline,
      findLatestByJobVersionId,
      create,
      claim,
      heartbeat,
      markFailedUnclaimed,
      markStaleFailed,
      markSucceeded,
      markFailed,
      markRetryPending,
      findByIdWithPipeline,
      findByPublicIdWithPipeline,
    } as unknown as JobIntelligenceRunsRepository,
    realtime as unknown as DomainRealtimePublisher,
  );

  return {
    service,
    mocks: {
      transaction,
      findForAccess,
      lockActiveOwnedByPublicId,
      findActiveOwnedByPublicId,
      findByJobAndPublicId,
      findById,
      findActiveByCodeAndType,
      prepareDictionary,
      findLatestByJobVersionAndPipeline,
      findLatestByJobVersionId,
      create,
      claim,
      heartbeat,
      markFailedUnclaimed,
      markStaleFailed,
      markSucceeded,
      markFailed,
      markRetryPending,
      findByIdWithPipeline,
      findByPublicIdWithPipeline,
      extractJobIntelligence,
      enqueueJobIntelligence,
      isStale,
      staleFailure,
      realtime,
    },
  };
}

describe('JobIntelligenceService', () => {
  it('creates and enqueues an append-only intelligence run', async () => {
    const { service, mocks } = createService();

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor),
    ).resolves.toMatchObject({ reused: false });

    expect(mocks.lockActiveOwnedByPublicId).toHaveBeenCalledWith(
      jobId,
      1n,
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        jobVersionId: 20n,
        pipelineVersionId: pipelineId,
        requestedByUserId: userId,
        sourceSnapshot: sourceSnapshot(),
        sourceHash: hashJson(sourceSnapshot()),
        dictionaryHash: dictionaryHash(),
      }),
      expect.anything(),
    );
    expect(mocks.enqueueJobIntelligence).toHaveBeenCalledTimes(1);
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
  });

  it('reuses a successful run when source, dictionary and pipeline are unchanged', async () => {
    const previous = run();
    const { service, mocks } = createService({ latest: previous });
    mocks.findByIdWithPipeline.mockResolvedValue(previous as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor),
    ).resolves.toEqual({ run: previous, reused: true });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('creates a new run when force rerun follows a successful run', async () => {
    const { service, mocks } = createService({ latest: run() });

    await service.analyze(companyId, jobId, jobVersionId, actor, {
      force: true,
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueJobIntelligence).toHaveBeenCalledTimes(1);
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('reuses an in-flight run even when force rerun is requested', async () => {
    const processing = run({ status: 'PROCESSING', completedAt: null });
    const { service, mocks } = createService({ latest: processing });
    mocks.findByIdWithPipeline.mockResolvedValue(processing as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor, { force: true }),
    ).resolves.toEqual({ run: processing, reused: true });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('fails a stale in-flight run and creates a replacement', async () => {
    const stale = run({ status: 'PROCESSING', completedAt: null });
    const { service, mocks } = createService({ latest: stale });
    mocks.isStale.mockReturnValue(true);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor),
    ).resolves.toMatchObject({ reused: false });
    expect(mocks.markStaleFailed).toHaveBeenCalledWith(
      stale.id,
      STALE_CUTOFF,
      {
        errorCode: 'AI_RUN_STALE',
        errorMessage: 'AI run exceeded the recovery threshold',
      },
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueJobIntelligence).toHaveBeenCalledTimes(1);
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('fails a stale orphan even when the current source identity changed', async () => {
    const stale = run({
      status: 'PROCESSING',
      completedAt: null,
      sourceHash: hashJson(sourceSnapshot({ description: 'Old description' })),
    });
    const { service, mocks } = createService({ latest: stale });
    mocks.isStale.mockReturnValue(true);

    await service.analyze(companyId, jobId, jobVersionId, actor);
    expect(mocks.markStaleFailed).toHaveBeenCalledWith(
      stale.id,
      STALE_CUTOFF,
      expect.objectContaining({ errorCode: 'AI_RUN_STALE' }),
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('creates a new run when draft source changes without changing JobVersion id', async () => {
    const previous = run({
      sourceHash: hashJson(
        sourceSnapshot({ requirements: ['Old requirement'] }),
      ),
    });
    const { service, mocks } = createService({ latest: previous });

    await service.analyze(companyId, jobId, jobVersionId, actor);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('creates a new run when the canonical skill dictionary changes', async () => {
    const previous = run({
      dictionaryHash: hashJson({ skills: [], aliases: [] }),
    });
    const { service, mocks } = createService({ latest: previous });

    await service.analyze(companyId, jobId, jobVersionId, actor);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a reviewer before locking or processing the job', async () => {
    const { service, mocks } = createService({ role: 'REVIEWER' });

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.lockActiveOwnedByPublicId).not.toHaveBeenCalled();
  });

  it('rejects a job version that does not belong to the requested job', async () => {
    const { service, mocks } = createService();
    mocks.findByJobAndPublicId.mockResolvedValue(null as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, actor),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('marks the run failed when AI references an unknown canonical skill', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.extractJobIntelligence.mockReturnValue({
      ...intelligence,
      skills: [{ ...intelligence.skills[0]!, skillId: 'unknown-skill' }],
    } as never);

    await expect(service.processQueuedRun(run().publicId)).rejects.toThrow(
      'unknown canonical skill',
    );
    expect(mocks.markFailed).toHaveBeenCalledWith(
      run().id,
      CLAIM_TOKEN,
      expect.objectContaining({ errorCode: 'AI_INVALID_RESPONSE' }),
    );
  });

  it('fails permanently without retry when the extractor rejects the input', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.extractJobIntelligence.mockImplementation(() => {
      throw new AiClientError(
        'JOB_INTELLIGENCE_INPUT_INVALID',
        'Job intelligence input is invalid',
      );
    });

    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({
      code: 'JOB_INTELLIGENCE_INPUT_INVALID',
      retryable: false,
    });
    expect(mocks.markFailed).toHaveBeenCalledWith(
      run().id,
      CLAIM_TOKEN,
      expect.objectContaining({ errorCode: 'JOB_INTELLIGENCE_INPUT_INVALID' }),
    );
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });

  it('returns unexpected extractor failures to PENDING for BullMQ retry', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.extractJobIntelligence.mockImplementation(() => {
      throw new Error('boom');
    });

    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({
      code: 'JOB_INTELLIGENCE_FAILED',
      retryable: true,
    });
    expect(mocks.markRetryPending).toHaveBeenCalledWith(
      run().id,
      CLAIM_TOKEN,
      expect.objectContaining({ errorCode: 'JOB_INTELLIGENCE_FAILED' }),
    );
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('fails nonterminal work queued under a superseded parser pipeline', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({
        status: 'PENDING',
        rawOutput: null,
        completedAt: null,
        pipelineVersionId: 99n,
      }) as never,
    );

    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({
      code: 'PARSER_PIPELINE_SUPERSEDED',
      retryable: false,
    });
    expect(mocks.markFailedUnclaimed).toHaveBeenCalledWith(
      run().id,
      expect.objectContaining({
        errorCode: 'PARSER_PIPELINE_SUPERSEDED',
        errorMessage:
          'Analysis needs to be requested again after a processing update',
      }),
    );
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('fails queued work when the active job parser pipeline is missing', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.findActiveByCodeAndType.mockResolvedValueOnce(null as never);

    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({
      code: 'PARSER_PIPELINE_NOT_CONFIGURED',
      retryable: false,
    });
    expect(mocks.markFailedUnclaimed).toHaveBeenCalledWith(
      run().id,
      expect.objectContaining({
        errorCode: 'PARSER_PIPELINE_NOT_CONFIGURED',
        errorMessage: 'Processing configuration is unavailable',
      }),
    );
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('reports the latest run as stale when the current source changed', async () => {
    const previous = run({
      sourceHash: hashJson(sourceSnapshot({ description: 'Old description' })),
    });
    const { service } = createService({ latest: previous });

    await expect(
      service.latest(companyId, jobId, jobVersionId, actor),
    ).resolves.toMatchObject({ run: previous, stale: true });
  });

  it('hints a new run only after the prepare transaction commits, even if enqueue then fails', async () => {
    const { service, mocks } = createService({ latest: run() });
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    mocks.transaction.mockImplementation(
      async (callback: (client: object) => Promise<unknown>) => {
        const value = await callback({});
        await gate;
        return value;
      },
    );
    mocks.enqueueJobIntelligence.mockRejectedValue(new Error('queue down'));

    const result = service.analyze(companyId, jobId, jobVersionId, actor, {
      force: true,
    });
    const settled = expect(result).rejects.toMatchObject({
      response: { code: 'QUEUE_UNAVAILABLE' },
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.realtime.jobIntelligenceChanged).not.toHaveBeenCalled();

    release();
    await settled;
    expect(mocks.realtime.jobIntelligenceChanged).toHaveBeenCalledTimes(1);
  });

  it('does not hint when a run is reused or the prepare transaction rolls back', async () => {
    const processing = run({ status: 'PROCESSING', completedAt: null });
    const reused = createService({ latest: processing });
    reused.mocks.findByIdWithPipeline.mockResolvedValue(processing as never);
    await reused.service.analyze(companyId, jobId, jobVersionId, actor);
    expect(reused.mocks.realtime.jobIntelligenceChanged).not.toHaveBeenCalled();

    const rolledBack = createService({ latest: run() });
    rolledBack.mocks.transaction.mockImplementation(
      async (callback: (client: object) => Promise<unknown>) => {
        await callback({});
        throw new Error('commit failed');
      },
    );
    await expect(
      rolledBack.service.analyze(companyId, jobId, jobVersionId, actor, {
        force: true,
      }),
    ).rejects.toThrow('commit failed');
    expect(
      rolledBack.mocks.realtime.jobIntelligenceChanged,
    ).not.toHaveBeenCalled();
  });

  it('hints processing and the committed success of a queued run', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );

    await service.processQueuedRun(run().publicId);
    expect(mocks.realtime.jobIntelligenceChanged.mock.calls).toEqual([
      [run().publicId],
      [run().publicId],
    ]);
    expect(
      mocks.realtime.jobIntelligenceChanged.mock.invocationCallOrder[1],
    ).toBeGreaterThan(mocks.markSucceeded.mock.invocationCallOrder[0]!);
  });

  it('hints failures and retries only when the write changed a row', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.extractJobIntelligence.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({ retryable: true });
    // processing + retry-pending
    expect(mocks.realtime.jobIntelligenceChanged).toHaveBeenCalledTimes(2);

    mocks.realtime.jobIntelligenceChanged.mockClear();
    mocks.markRetryPending.mockResolvedValue(false);
    await expect(
      service.processQueuedRun(run().publicId),
    ).resolves.toBeUndefined();
    // Only the processing hint; the lost retry write is not announced.
    expect(mocks.realtime.jobIntelligenceChanged).toHaveBeenCalledTimes(1);
  });

  it('does not hint when another worker already owns the run', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.claim.mockResolvedValue(null);

    await service.processQueuedRun(run().publicId);
    expect(mocks.realtime.jobIntelligenceChanged).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
  });

  it('does not deliver an owned PROCESSING run and writes nothing', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({
        status: 'PROCESSING',
        rawOutput: null,
        completedAt: null,
      }) as never,
    );

    await expect(
      service.processQueuedRun(run().publicId),
    ).resolves.toBeUndefined();
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markFailedUnclaimed).not.toHaveBeenCalled();
    expect(mocks.realtime.jobIntelligenceChanged).not.toHaveBeenCalled();
  });

  it('writes nothing once the success write finds the claim gone', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.markSucceeded.mockResolvedValue(false);

    await expect(
      service.processQueuedRun(run().publicId),
    ).resolves.toBeUndefined();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
    // Only the processing hint; no success or failure hint.
    expect(mocks.realtime.jobIntelligenceChanged).toHaveBeenCalledTimes(1);
  });

  it('stops before extracting once a heartbeat reports the claim lost', async () => {
    const { service, mocks } = createService({ heartbeatMs: 2 });
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({ status: 'PENDING', rawOutput: null, completedAt: null }) as never,
    );
    mocks.heartbeat.mockResolvedValue(false);
    mocks.realtime.jobIntelligenceChanged.mockImplementation(async () => {
      await sleep(40);
    });

    await expect(
      service.processQueuedRun(run().publicId),
    ).resolves.toBeUndefined();
    expect(mocks.heartbeat).toHaveBeenCalledWith(run().id, CLAIM_TOKEN);
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });

  it('hints a queued run failed before processing', async () => {
    const { service, mocks } = createService();
    mocks.findByPublicIdWithPipeline.mockResolvedValue(
      run({
        status: 'PENDING',
        rawOutput: null,
        completedAt: null,
        pipelineVersionId: 99n,
      }) as never,
    );
    await expect(
      service.processQueuedRun(run().publicId),
    ).rejects.toMatchObject({ code: 'PARSER_PIPELINE_SUPERSEDED' });
    expect(mocks.realtime.jobIntelligenceChanged).toHaveBeenCalledWith(
      run().publicId,
    );
  });
});

describe('JobIntelligenceService company actor authorization', () => {
  it.each(['NONE', 'REVIEWER'] as const)(
    'lets admin analyze with %s membership and preserves requested-by attribution',
    async (membershipKind) => {
      const { service, mocks } = createService({
        hasMembership: membershipKind !== 'NONE',
        role: 'REVIEWER',
        memberUserId: adminActor.id,
      });

      await service.analyze(companyId, jobId, jobVersionId, adminActor);

      expect(mocks.findForAccess).toHaveBeenCalledWith(
        companyId,
        adminActor.id,
        expect.anything(),
      );
      expect(mocks.lockActiveOwnedByPublicId).toHaveBeenCalledWith(
        jobId,
        1n,
        expect.anything(),
      );
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          requestedByUserId: adminActor.id,
          jobVersionId: source.id,
        }),
        expect.anything(),
      );
    },
  );

  it('keeps latest intelligence behind manage access for an ordinary REVIEWER', async () => {
    const { service, mocks } = createService({ role: 'REVIEWER' });

    await expect(
      service.latest(companyId, jobId, jobVersionId, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(mocks.findActiveOwnedByPublicId).not.toHaveBeenCalled();
    expect(mocks.findLatestByJobVersionId).not.toHaveBeenCalled();
  });

  it('lets admin read latest without membership while retaining job/version predicates', async () => {
    const previous = run();
    const { service, mocks } = createService({
      hasMembership: false,
      latest: previous,
    });

    await expect(
      service.latest(companyId, jobId, jobVersionId, adminActor),
    ).resolves.toMatchObject({ run: previous });
  });

  it('rejects a wrong-company job before creating an admin intelligence run', async () => {
    const { service, mocks } = createService({ hasMembership: false });
    mocks.lockActiveOwnedByPublicId.mockResolvedValue(false);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, adminActor),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.lockActiveOwnedByPublicId).toHaveBeenCalledWith(
      jobId,
      1n,
      expect.anything(),
    );
    expect(mocks.findByJobAndPublicId).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('rejects an admin analysis with a version from another job', async () => {
    const { service, mocks } = createService({ hasMembership: false });
    mocks.findByJobAndPublicId.mockResolvedValue(null as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, adminActor),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.findByJobAndPublicId).toHaveBeenCalledWith(
      10n,
      jobVersionId,
      expect.anything(),
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('does not return latest intelligence for another company job to admin', async () => {
    const { service, mocks } = createService({ hasMembership: false });
    mocks.findActiveOwnedByPublicId.mockResolvedValue(null as never);

    await expect(
      service.latest(companyId, jobId, jobVersionId, adminActor),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.findByJobAndPublicId).not.toHaveBeenCalled();
    expect(mocks.findLatestByJobVersionId).not.toHaveBeenCalled();
  });

  it('does not return latest intelligence for a version belonging to another job', async () => {
    const { service, mocks } = createService({ hasMembership: false });
    mocks.findByJobAndPublicId.mockResolvedValue(null as never);
    await expect(
      service.latest(companyId, jobId, jobVersionId, adminActor),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.findLatestByJobVersionId).not.toHaveBeenCalled();
  });
});
