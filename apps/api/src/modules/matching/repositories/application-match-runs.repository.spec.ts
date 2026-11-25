import { describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { CalculatedApplicationMatch } from '../types/application-matching-execution.type';
import { ApplicationMatchRunsRepository } from './application-match-runs.repository';

const token = '94dfd7ae-c742-4475-9211-1bb2a2fc7707';
const now = new Date('2026-11-13T00:00:00Z');
const run = {
  id: 10n,
  applicationId: 1n,
  resumeParseRunId: 3n,
  jobVersionId: 2n,
  pipelineVersionId: 4n,
  createdAt: now,
};
const payload: CalculatedApplicationMatch = {
  overallScore: 85.29,
  components: [
    {
      componentCode: 'SKILL',
      rawScore: 100,
      weight: '0.705882',
      weightedScore: 70.588235,
      details: { formulaVersion: 'skill-weighted-exact-v1' },
    },
  ],
  skillResults: [
    {
      jobVersionSkillId: 5n,
      resumeSkillId: 8n,
      status: 'MATCHED',
      similarityScore: 1,
      evidenceText: 'TypeScript',
    },
  ],
};

function createRepository(
  options: {
    owned?: boolean;
    latestParseId?: bigint;
    active?: boolean;
    code?: string;
    current?: { id: bigint; createdAt: Date } | null;
  } = {},
) {
  const queryRaw = jest.fn(async () =>
    options.owned === false ? [] : [{ id: 10n }],
  );
  const componentCreateMany = jest.fn(async () => ({ count: 1 }));
  const skillCreateMany = jest.fn(async () => ({ count: 1 }));
  const update = jest.fn(async () => run);
  const updateMany = jest.fn(async () => ({ count: 1 }));
  const findUnique = jest.fn<() => Promise<unknown>>().mockResolvedValue(null);
  const create = jest.fn(async () => run);
  const findFirst = jest.fn(async () => run);
  const applicationUpdate = jest.fn(async () => ({ id: 1n }));
  const applicationFindUnique = jest.fn(async () => ({ currentMatchRun: run }));
  const tx = {
    $queryRaw: queryRaw,
    matchScoreComponent: { createMany: componentCreateMany },
    matchSkillResult: { createMany: skillCreateMany },
    applicationMatchRun: {
      update,
      updateMany,
      findUniqueOrThrow: jest.fn(async () => ({
        ...run,
        pipelineVersion: { config: { pinned: true } },
      })),
    },
    application: {
      update: applicationUpdate,
      findUniqueOrThrow: jest.fn(async () => ({
        id: 1n,
        jobVersionId: 2n,
        resumeVersionId: 6n,
        currentMatchRun: options.current ?? null,
      })),
    },
    resumeParseRun: {
      findFirst: jest.fn(async () => ({ id: options.latestParseId ?? 3n })),
    },
    aiPipelineVersion: {
      findUnique: jest.fn(async () => ({
        isActive: options.active ?? true,
        code: options.code ?? 'matching-hybrid-v3',
      })),
    },
  };
  const updateManyAndReturn = jest.fn(async () => [
    { publicId: 'MatchRun0001' },
    { publicId: 'MatchRun0002' },
  ]);
  const transaction = jest.fn(
    async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  );
  const repository = new ApplicationMatchRunsRepository({
    $transaction: transaction,
    applicationMatchRun: {
      create,
      findUnique,
      findFirst,
      updateMany,
      updateManyAndReturn,
    },
    application: { findUnique: applicationFindUnique },
  } as unknown as PrismaService);
  return {
    repository,
    queryRaw,
    componentCreateMany,
    skillCreateMany,
    update,
    updateMany,
    updateManyAndReturn,
    findUnique,
    findFirst,
    create,
    applicationUpdate,
    applicationFindUnique,
    tx,
  };
}

describe('ApplicationMatchRunsRepository', () => {
  it('locks the matching owner before inserting any children and promotes compatible current', async () => {
    const f = createRepository();
    await expect(
      f.repository.persistSucceeded(10n, token, payload, { makeCurrent: true }),
    ).resolves.toBe(true);
    expect(f.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      f.componentCreateMany.mock.invocationCallOrder[0]!,
    );
    expect(f.componentCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ matchRunId: 10n, componentCode: 'SKILL' }),
      ],
    });
    expect(f.skillCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          matchRunId: 10n,
          evidenceText: 'TypeScript',
        }),
      ],
    });
    expect(f.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10n },
        data: expect.objectContaining({
          status: 'SUCCEEDED',
          claimToken: null,
          heartbeatAt: null,
        }),
      }),
    );
    expect(f.applicationUpdate).toHaveBeenCalledWith({
      where: { id: 1n },
      data: { currentMatchRunId: 10n },
    });
  });

  it('rejects lost owners before children, status, retry, failure or pointer writes', async () => {
    const f = createRepository({ owned: false });
    await expect(
      f.repository.persistSucceeded(10n, token, payload, { makeCurrent: true }),
    ).resolves.toBe(false);
    await expect(
      f.repository.markRetryPending(10n, token, {
        errorCode: 'AI_TIMEOUT',
        errorMessage: 'timeout',
      }),
    ).resolves.toBe(false);
    await expect(
      f.repository.markFailed(10n, token, {
        errorCode: 'MATCHING_FAILED',
        errorMessage: 'failed',
      }),
    ).resolves.toBe(false);
    expect(f.componentCreateMany).not.toHaveBeenCalled();
    expect(f.skillCreateMany).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.applicationUpdate).not.toHaveBeenCalled();
  });

  it('persists detached semantic history and unavailable components as null', async () => {
    const f = createRepository();
    await f.repository.persistSucceeded(
      10n,
      token,
      {
        ...payload,
        overallScore: null,
        components: [
          {
            componentCode: 'SKILL_SEMANTIC',
            rawScore: null,
            weight: '0',
            weightedScore: null,
            details: { status: 'UNAVAILABLE' },
          },
        ],
      },
      { makeCurrent: false },
    );
    expect(f.componentCreateMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ rawScore: null, weightedScore: null })],
    });
    expect(f.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          overallScore: null,
          status: 'SUCCEEDED',
        }),
      }),
    );
    expect(f.applicationUpdate).not.toHaveBeenCalled();
  });

  it.each([
    { latestParseId: 99n },
    { active: false },
    { code: 'matching-baseline-v1' },
    { code: 'matching-semantic-v1.1' },
    { current: { id: 11n, createdAt: now } },
    { current: { id: 9n, createdAt: new Date(now.getTime() + 1) } },
  ])(
    'keeps valid historical success without replacing incompatible/newer current: %p',
    async (options) => {
      const f = createRepository(options);
      await expect(
        f.repository.persistSucceeded(10n, token, payload, {
          makeCurrent: true,
        }),
      ).resolves.toBe(true);
      expect(f.update).toHaveBeenCalled();
      expect(f.applicationUpdate).not.toHaveBeenCalled();
    },
  );

  it('propagates transaction failure instead of reporting successful publication', async () => {
    const f = createRepository();
    f.componentCreateMany.mockRejectedValueOnce(new Error('write failure'));
    await expect(
      f.repository.persistSucceeded(10n, token, payload, { makeCurrent: true }),
    ).rejects.toThrow('write failure');
    expect(f.update).not.toHaveBeenCalled();
    expect(f.applicationUpdate).not.toHaveBeenCalled();
  });

  it('claims only pending runs with fresh ownership and full pinned config', async () => {
    const f = createRepository();
    const claimed = await f.repository.claim('MatchRun0001');
    expect(f.updateMany).toHaveBeenCalledWith({
      where: { publicId: 'MatchRun0001', status: 'PENDING' },
      data: expect.objectContaining({
        status: 'PROCESSING',
        claimToken: expect.any(String),
        heartbeatAt: expect.any(Date),
        startedAt: expect.any(Date),
        completedAt: null,
      }),
    });
    expect(claimed).toMatchObject({
      pipelineVersion: { config: { pinned: true } },
      claimToken: expect.any(String),
      heartbeatAt: expect.any(Date),
    });
    f.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(f.repository.claim('MatchRun0001')).resolves.toBeNull();
  });

  it('fences heartbeat and recovers with heartbeat-first legacy fallback', async () => {
    const f = createRepository();
    await expect(f.repository.heartbeat(10n, token)).resolves.toBe(true);
    expect(f.updateMany).toHaveBeenLastCalledWith({
      where: { id: 10n, status: 'PROCESSING', claimToken: token },
      data: { heartbeatAt: expect.any(Date) },
    });
    await expect(
      f.repository.resetStaleProcessingToPending(now),
    ).resolves.toEqual(['MatchRun0001', 'MatchRun0002']);
    expect(f.updateManyAndReturn).toHaveBeenLastCalledWith({
      where: {
        status: 'PROCESSING',
        OR: [
          { heartbeatAt: { lte: now } },
          { heartbeatAt: null, startedAt: { lte: now } },
          { heartbeatAt: null, startedAt: null, createdAt: { lte: now } },
        ],
      },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
      },
      select: { publicId: true },
    });
  });

  it('clears ownership on retry/terminal transition with retained failure metadata', async () => {
    const f = createRepository();
    const input = { errorCode: 'AI_TIMEOUT', errorMessage: 'timeout' };
    await f.repository.markRetryPending(10n, token, input);
    expect(f.update).toHaveBeenLastCalledWith({
      where: { id: 10n },
      data: {
        ...input,
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
      },
    });
    await f.repository.markFailed(10n, token, input);
    expect(f.update).toHaveBeenLastCalledWith({
      where: { id: 10n },
      data: {
        ...input,
        status: 'FAILED',
        claimToken: null,
        heartbeatAt: null,
        completedAt: expect.any(Date),
      },
    });
  });

  it('returns an exact-key P2002 winner without mutating or swallowing unrelated unique errors', async () => {
    const f = createRepository();
    const input = {
      applicationId: 1n,
      jobVersionId: 2n,
      resumeParseRunId: 3n,
      pipelineVersionId: 4n,
      idempotencyKey: 'application-match-v2:1:2:3:4',
    };
    const unique = Object.assign(new Error('unique'), { code: 'P2002' });
    f.create.mockRejectedValueOnce(unique);
    f.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(run);
    await expect(f.repository.createOrReusePending(input)).resolves.toBe(run);
    expect(f.findUnique).toHaveBeenLastCalledWith({
      where: { idempotencyKey: input.idempotencyKey },
    });
    f.create.mockRejectedValueOnce(unique);
    f.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(f.repository.createOrReusePending(input)).rejects.toBe(unique);
  });

  it('reuses existing terminal identity without resetting it', async () => {
    const f = createRepository();
    const existing = { ...run, status: 'FAILED' };
    f.findUnique.mockResolvedValueOnce(existing);
    await expect(
      f.repository.createOrReusePending({
        applicationId: 1n,
        jobVersionId: 2n,
        resumeParseRunId: 3n,
        pipelineVersionId: 4n,
        idempotencyKey: 'key',
      }),
    ).resolves.toBe(existing);
    expect(f.create).not.toHaveBeenCalled();
  });

  it('scopes historical and current reads to the application', async () => {
    const f = createRepository();
    await f.repository.findByPublicIdForApplication('MatchRun0001', 1n);
    expect(f.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { publicId: 'MatchRun0001', applicationId: 1n },
      }),
    );
    await expect(f.repository.findCurrentByApplicationId(1n)).resolves.toEqual(
      run,
    );
    expect(f.applicationFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1n },
        select: expect.objectContaining({
          currentMatchRun: expect.any(Object),
        }),
      }),
    );
  });
});
