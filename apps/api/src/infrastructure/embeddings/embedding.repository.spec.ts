import type { EmbeddingProfileIdentity } from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../database/prisma.service';
import type { MetricsService } from '../metrics/metrics.service';
import type { Prisma } from '../../generated/prisma/client';
import { EmbeddingRepository } from './embedding.repository';

const profile: EmbeddingProfileIdentity = {
  provider: 'sentence-transformers',
  model: 'BAAI/bge-m3',
  revision: 'revision-1',
  device: 'cpu',
  dtype: 'float32',
  outputDimension: 3,
  maxLength: 1024,
  normalized: true,
  configHash: 'a'.repeat(64),
};

describe('EmbeddingRepository', () => {
  it('avoids storage for empty eligibility and rejects incompatible requests', async () => {
    const queryRaw = jest.fn();
    const repository = new EmbeddingRepository(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      {} as MetricsService,
    );
    const actual = { ...profile, outputDimension: 1024 };
    await expect(
      repository.findRecommendationNeighbors(1n, [], actual),
    ).resolves.toEqual([]);
    await expect(
      repository.findRecommendationNeighbors(1n, [], profile),
    ).rejects.toThrow('dimension 1024');
    for (const limit of [0, -1, 51, 1.5, Number.NaN]) {
      await expect(
        repository.findRecommendationNeighbors(1n, [], actual, limit),
      ).rejects.toThrow('limit must be between 1 and 50');
    }
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('sends the recommendation corpus as two array parameters, never one bind per job', async () => {
    const queryRaw = jest.fn(async (_query: Prisma.Sql) => []);
    const observeDatabaseQuery = jest.fn();
    const repository = new EmbeddingRepository(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      { observeDatabaseQuery } as unknown as MetricsService,
    );
    const candidates = Array.from({ length: 40_000 }, (_, index) => ({
      jobVersionId: BigInt(index + 1),
      sourceHash: 'd'.repeat(64),
    }));
    await repository.findRecommendationNeighbors(
      1n,
      candidates,
      { ...profile, outputDimension: 1024 },
      50,
    );
    const query = queryRaw.mock.calls[0]![0];
    expect(query.sql).toContain('unnest(');
    expect(query.sql).not.toContain('VALUES');
    const arrays = query.values.filter(Array.isArray);
    expect(arrays).toHaveLength(2);
    expect(arrays[0]).toHaveLength(40_000);
    expect(arrays[0]![0]).toBe('1');
    expect(query.values.length).toBeLessThan(40);
  });

  it('locks the embedding owner before replacing the current record', async () => {
    const record = {
      id: 10n,
      identityHash: 'b'.repeat(64),
      sourceKey: 'recommendation:resume-context',
      sourceHash: 'c'.repeat(64),
    };
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([record]);
    const executeRaw = jest.fn(async () => 0);
    const tx = { $queryRaw: queryRaw, $executeRaw: executeRaw };
    const transaction = jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    const repository = new EmbeddingRepository(
      { $transaction: transaction } as unknown as PrismaService,
      {} as MetricsService,
    );

    await expect(
      repository.persist(
        {
          sourceType: 'RESUME_PARSE_RUN',
          resumeParseRunId: 5n,
          jobVersionId: null,
        },
        'retrieval_query',
        profile,
        [
          {
            ...record,
            granularity: 'RECOMMENDATION_CONTEXT',
            vector: [0.1, 0.2, 0.3],
          },
        ],
      ),
    ).resolves.toEqual([record]);

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      executeRaw.mock.invocationCallOrder[0]!,
    );
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      queryRaw.mock.invocationCallOrder[1]!,
    );
  });
});
