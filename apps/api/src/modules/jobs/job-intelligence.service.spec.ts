import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AiClientService } from '../../infrastructure/ai/ai-client.service';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import type { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { SkillDictionaryService } from '../skills/skill-dictionary.service';
import { JobIntelligenceService } from './job-intelligence.service';
import type { JobCompanyMembershipsRepository } from './repositories/job-company-memberships.repository';
import type { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import type { JobVersionsRepository } from './repositories/job-versions.repository';
import type { JobsRepository } from './repositories/jobs.repository';

const companyId = '0198c8e8-0000-7000-8000-000000000001';
const userId = '0198c8e8-0000-7000-8000-000000000002';
const jobId = '0198c8e8-0000-7000-8000-000000000010';
const jobVersionId = '0198c8e8-0000-7000-8000-000000000020';
const pipelineId = '0198c8e8-0000-7000-8000-000000000030';
const skillId = '0198c8e8-0000-7000-8000-000000000040';

const source = {
  id: jobVersionId,
  jobId,
  title: 'Backend Engineer',
  summary: 'Build reliable services.',
  description: 'Develop backend systems.',
  responsibilities: 'Build APIs.',
  requirements: 'Must have TypeScript.',
};
const pipeline = {
  id: pipelineId,
  code: 'job-intelligence-v1.0',
  pipelineType: 'JOB_PARSER',
  semanticVersion: '1.0.0',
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
    requirements: value.requirements,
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
    id: '0198c8e8-0000-7000-8000-000000000050',
    jobVersionId,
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
  } = {},
) {
  const tx = {};
  const transaction = jest.fn(
    async (callback: (client: object) => Promise<unknown>) => callback(tx),
  );
  const findMembership = jest.fn(async () => ({
    status: 'ACTIVE',
    role: options.role ?? 'RECRUITER',
  }));
  const lockActiveOwnedById = jest.fn(async () => true);
  const findActiveOwnedById = jest.fn(async () => ({ id: jobId, companyId }));
  const findByJobAndId = jest.fn(async () => options.source ?? source);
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
  const markProcessing = jest.fn(async () => true);
  const markSucceeded = jest.fn(async () => true);
  const markFailed = jest.fn(async () => true);
  const completed = run();
  const findByIdWithPipeline = jest.fn(async () => completed);
  const extractJobIntelligence = jest.fn(async () => intelligence);
  const isStale = jest.fn(() => false);
  const staleFailure = jest.fn(() => ({
    code: 'AI_RUN_STALE',
    message: 'AI run exceeded the recovery threshold',
  }));

  const service = new JobIntelligenceService(
    { $transaction: transaction } as unknown as PrismaService,
    { extractJobIntelligence } as unknown as AiClientService,
    { isStale, staleFailure } as unknown as AiRunPolicyService,
    { findActiveByCodeAndType } as unknown as AiPipelineVersionsRepository,
    { prepare: prepareDictionary } as unknown as SkillDictionaryService,
    { lockActiveOwnedById, findActiveOwnedById } as unknown as JobsRepository,
    { findByJobAndId } as unknown as JobVersionsRepository,
    {
      findByCompanyAndUser: findMembership,
    } as unknown as JobCompanyMembershipsRepository,
    {
      findLatestByJobVersionAndPipeline,
      findLatestByJobVersionId,
      create,
      markProcessing,
      markSucceeded,
      markFailed,
      findByIdWithPipeline,
    } as unknown as JobIntelligenceRunsRepository,
  );

  return {
    service,
    mocks: {
      transaction,
      findMembership,
      lockActiveOwnedById,
      findActiveOwnedById,
      findByJobAndId,
      findActiveByCodeAndType,
      prepareDictionary,
      findLatestByJobVersionAndPipeline,
      findLatestByJobVersionId,
      create,
      markProcessing,
      markSucceeded,
      markFailed,
      findByIdWithPipeline,
      extractJobIntelligence,
      isStale,
      staleFailure,
    },
  };
}

describe('JobIntelligenceService', () => {
  it('creates, processes and persists an append-only intelligence run', async () => {
    const { service, mocks } = createService();

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).resolves.toMatchObject({ reused: false });

    expect(mocks.lockActiveOwnedById).toHaveBeenCalledWith(
      jobId,
      companyId,
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        jobVersionId,
        pipelineVersionId: pipelineId,
        requestedByUserId: userId,
        sourceSnapshot: sourceSnapshot(),
        sourceHash: hashJson(sourceSnapshot()),
        dictionaryHash: dictionaryHash(),
      }),
      expect.anything(),
    );
    expect(mocks.extractJobIntelligence).toHaveBeenCalledWith({
      ...sourceSnapshot(),
      skills: dictionary.skills,
      aliases: dictionary.aliases,
    });
    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        rawOutput: intelligence,
        detectedLanguage: 'en',
        warnings: [],
      }),
    );
  });

  it('reuses a successful run when source, dictionary and pipeline are unchanged', async () => {
    const previous = run();
    const { service, mocks } = createService({ latest: previous });
    mocks.findByIdWithPipeline.mockResolvedValue(previous as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).resolves.toEqual({ run: previous, reused: true });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.extractJobIntelligence).not.toHaveBeenCalled();
  });

  it('creates a new run when force rerun follows a successful run', async () => {
    const { service, mocks } = createService({ latest: run() });

    await service.analyze(companyId, jobId, jobVersionId, userId, {
      force: true,
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.extractJobIntelligence).toHaveBeenCalledTimes(1);
  });

  it('reuses an in-flight run even when force rerun is requested', async () => {
    const processing = run({ status: 'PROCESSING', completedAt: null });
    const { service, mocks } = createService({ latest: processing });
    mocks.findByIdWithPipeline.mockResolvedValue(processing as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId, { force: true }),
    ).resolves.toEqual({ run: processing, reused: true });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('fails a stale in-flight run and creates a replacement', async () => {
    const stale = run({ status: 'PROCESSING', completedAt: null });
    const { service, mocks } = createService({ latest: stale });
    mocks.isStale.mockReturnValue(true);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).resolves.toMatchObject({ reused: false });
    expect(mocks.markFailed).toHaveBeenCalledWith(
      stale.id,
      {
        errorCode: 'AI_RUN_STALE',
        errorMessage: 'AI run exceeded the recovery threshold',
      },
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.extractJobIntelligence).toHaveBeenCalledTimes(1);
  });

  it('fails a stale orphan even when the current source identity changed', async () => {
    const stale = run({
      status: 'PROCESSING',
      completedAt: null,
      sourceHash: hashJson(sourceSnapshot({ description: 'Old description' })),
    });
    const { service, mocks } = createService({ latest: stale });
    mocks.isStale.mockReturnValue(true);

    await service.analyze(companyId, jobId, jobVersionId, userId);
    expect(mocks.markFailed).toHaveBeenCalledWith(
      stale.id,
      expect.objectContaining({ errorCode: 'AI_RUN_STALE' }),
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('creates a new run when draft source changes without changing JobVersion id', async () => {
    const previous = run({
      sourceHash: hashJson(sourceSnapshot({ requirements: 'Old requirement' })),
    });
    const { service, mocks } = createService({ latest: previous });

    await service.analyze(companyId, jobId, jobVersionId, userId);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('creates a new run when the canonical skill dictionary changes', async () => {
    const previous = run({
      dictionaryHash: hashJson({ skills: [], aliases: [] }),
    });
    const { service, mocks } = createService({ latest: previous });

    await service.analyze(companyId, jobId, jobVersionId, userId);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a reviewer before locking or processing the job', async () => {
    const { service, mocks } = createService({ role: 'REVIEWER' });

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.lockActiveOwnedById).not.toHaveBeenCalled();
  });

  it('rejects a job version that does not belong to the requested job', async () => {
    const { service, mocks } = createService();
    mocks.findByJobAndId.mockResolvedValue(null as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('marks the run failed when AI references an unknown canonical skill', async () => {
    const { service, mocks } = createService();
    mocks.extractJobIntelligence.mockResolvedValue({
      ...intelligence,
      skills: [{ ...intelligence.skills[0]!, skillId: 'unknown-skill' }],
    } as never);

    await expect(
      service.analyze(companyId, jobId, jobVersionId, userId),
    ).rejects.toThrow('unknown canonical skill');
    expect(mocks.markFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ errorCode: 'AI_INVALID_RESPONSE' }),
    );
  });

  it('reports the latest run as stale when the current source changed', async () => {
    const previous = run({
      sourceHash: hashJson(sourceSnapshot({ description: 'Old description' })),
    });
    const { service } = createService({ latest: previous });

    await expect(
      service.latest(companyId, jobId, jobVersionId, userId),
    ).resolves.toMatchObject({ run: previous, stale: true });
  });
});
