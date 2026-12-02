import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import { CompaniesRepository } from './companies.repository';

function build() {
  const findMany = jest.fn(async (_args: unknown) => [] as unknown[]);
  const count = jest.fn(async (_args: unknown) => 0);
  const queryRaw = jest.fn(async (_sql: unknown) => [] as unknown[]);
  const db = {
    company: { findMany, count },
    $queryRaw: queryRaw,
  } as unknown as PrismaService;
  return { repository: new CompaniesRepository(db), findMany, count, queryRaw };
}

const now = new Date('2026-08-16T00:00:00.000Z');

describe('CompaniesRepository public listing', () => {
  it.each([undefined, 0, 1])(
    'uses the Prisma path for minActiveJobs=%s',
    async (minActiveJobs) => {
      const { repository, findMany, count, queryRaw } = build();
      await repository.findPublicPage({ now, minActiveJobs, skip: 0, take: 5 });
      await repository.countPublic({ now, minActiveJobs });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 5 }),
      );
      expect(count).toHaveBeenCalled();
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );

  it('pages and counts in SQL for minActiveJobs >= 2 with shared predicates', async () => {
    const { repository, findMany, queryRaw } = build();
    queryRaw.mockResolvedValueOnce([{ id: 2n }, { id: 1n }, { id: 3n }]);
    findMany.mockResolvedValueOnce([{ id: 1n }, { id: 2n }]);
    const query = {
      now,
      minActiveJobs: 2,
      locationId: 'LOC',
      q: '50%_x',
      skip: 10,
      take: 3,
    };

    const page = await repository.findPublicPage(query);
    expect(page).toEqual([{ id: 2n }, { id: 1n }]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [2n, 1n, 3n] } } }),
    );

    queryRaw.mockResolvedValueOnce([{ count: 4n }]);
    await expect(repository.countPublic(query)).resolves.toBe(4);

    const [pageSql, countSql] = queryRaw.mock.calls.map(
      ([sql]) => sql as Prisma.Sql,
    );
    expect(pageSql.sql).toContain('ORDER BY c.name ASC, c.id ASC');
    expect(pageSql.sql).toContain('LIMIT');
    expect(countSql.sql).not.toContain('LIMIT');
    for (const sql of [pageSql, countSql]) {
      expect(sql.sql).toContain('>= ?');
      expect(sql.values).toEqual(
        expect.arrayContaining([now, 'LOC', '%50\\%\\_x%', 2]),
      );
    }
    expect(pageSql.values).toEqual(expect.arrayContaining([3, 10]));
  });
});
