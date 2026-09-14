import type { EmbeddingProfileIdentity } from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../database/prisma.service';
import type { MetricsService } from '../metrics/metrics.service';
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
