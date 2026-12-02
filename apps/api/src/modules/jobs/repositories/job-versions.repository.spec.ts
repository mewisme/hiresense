import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import { JobVersionsRepository } from './job-versions.repository';

const query = { candidateProfileId: 7n, now: new Date('2026-12-02T00:00:00Z') };

function setup(ids: bigint[]) {
  const findMany = jest.fn(async (_args: unknown) => ids.map((id) => ({ id })));
  const queryRaw = jest.fn(async (_sql: Prisma.Sql) =>
    [...ids]
      .sort((a, b) => Number(a - b))
      .map((id) => ({
        jobVersionId: id,
        jobVersionPublicId: `job${id}`,
        sourceHash: 'a'.repeat(64),
        publishedAt: new Date('2026-12-01T00:00:00Z'),
      })),
  );
  const tx = {
    $executeRaw: jest.fn(async () => 0),
    jobVersion: { findMany },
    $queryRaw: queryRaw,
  };
  const repository = new JobVersionsRepository({
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
  } as unknown as PrismaService);
  return { repository, findMany, queryRaw };
}

describe('JobVersionsRepository.findRecommendationCorpusManifest', () => {
  it('caps the corpus to the most recently published eligible versions', async () => {
    const f = setup([30n, 10n, 20n]);
    await f.repository.findRecommendationCorpusManifest(query, 3);
    expect(f.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: 3,
      }),
    );
  });

  it('hashes the selection through one array parameter and returns entries by ascending id', async () => {
    const ids = Array.from({ length: 40_000 }, (_, index) =>
      BigInt(40_000 - index),
    );
    const f = setup(ids);
    const entries = await f.repository.findRecommendationCorpusManifest(
      query,
      40_000,
    );
    const sql = f.queryRaw.mock.calls[0]![0];
    expect(sql.sql).toContain('= ANY(');
    expect(sql.sql).not.toContain(' IN (');
    expect(sql.values).toHaveLength(1);
    expect(sql.values[0]).toHaveLength(40_000);
    expect(entries.map((entry) => entry.jobVersionId).slice(0, 3)).toEqual([
      '1',
      '2',
      '3',
    ]);
  });

  it('skips the hashing query for an empty corpus', async () => {
    const f = setup([]);
    await expect(
      f.repository.findRecommendationCorpusManifest(query, 2000),
    ).resolves.toEqual([]);
    expect(f.queryRaw).not.toHaveBeenCalled();
  });
});
