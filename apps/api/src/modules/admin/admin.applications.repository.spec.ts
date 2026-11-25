import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AdminApplicationsQueryDto } from './admin.dto';
import { AdminRepository } from './admin.repository';

const NOW = new Date('2026-11-14T12:00:00Z');

function fixture() {
  const scope = {
    rows: [] as Array<{ id: string; stageEnteredAt: string; idleDays: number }>,
    total: 0n,
    summary: { all: 45, applied: 10, inProgress: 25, stale: 15 },
    groups: {
      companies: [{ id: 'Company00001', name: 'Company', count: 45 }],
      jobs: [
        {
          id: 'Job000000001',
          title: 'Engineer',
          companyId: 'Company00001',
          count: 45,
        },
      ],
      stages: [{ code: 'APPLIED', count: 10 }],
    },
  };
  const companyFindMany = jest.fn(async () => [{ publicId: 'Company00001' }]);
  const jobFindMany = jest.fn(async () => [
    { publicId: 'Job000000001', company: { publicId: 'Company00001' } },
  ]);
  const queryRaw = jest.fn(async (_sql: Prisma.Sql) => [scope]);
  const applicationFindMany = jest.fn(
    async () => [] as Array<{ id: bigint; publicId: string }>,
  );
  const repository = new AdminRepository({
    company: { findMany: companyFindMany },
    job: { findMany: jobFindMany },
    application: { findMany: applicationFindMany },
    $queryRaw: queryRaw,
  } as unknown as PrismaService);
  return {
    repository,
    scope,
    companyFindMany,
    jobFindMany,
    queryRaw,
    applicationFindMany,
  };
}

describe('AdminRepository application inbox', () => {
  it('uses one base for independent facets and complete filtered count before pagination', async () => {
    const { repository, scope, queryRaw, applicationFindMany } = fixture();
    const query = Object.assign(new AdminApplicationsQueryDto(), {
      companyIds: ['Company00001'],
      jobIds: ['Job000000001'],
      stageCodes: ['SCREENING'],
      q: '100%_Alice',
      appliedFrom: '2026-11-01T00:00:00Z',
      appliedBefore: '2026-11-14T00:00:00Z',
      page: 2,
      limit: 20,
      staleOnly: true,
      idleDays: 14,
      sortDirection: 'asc',
    });
    const result = await repository.listApplications(query, NOW);
    const sql = queryRaw.mock.calls[0][0];
    const base = sql.sql.slice(
      sql.sql.indexOf('WITH base AS'),
      sql.sql.indexOf('), filtered AS'),
    );
    expect(base).toContain('c.deleted_at IS NULL');
    expect(base).toContain('a.applied_at >=');
    expect(base).toContain('a.applied_at <');
    expect(base).toContain('strpos(lower(cp.full_name)');
    expect(base).not.toContain('stage_code IN');
    expect(base).not.toContain('WHERE is_stale');
    expect(sql.sql).toContain(
      'SELECT * FROM base WHERE TRUE AND stage_code IN (?) AND is_stale',
    );
    expect(sql.sql).toContain('SELECT count(*) FROM filtered');
    expect(sql.sql).toContain('ORDER BY applied_at ASC, id ASC');
    expect(sql.sql).toContain('LIMIT ? OFFSET ?');
    expect(sql.values).toEqual(
      expect.arrayContaining([
        'Company00001',
        'Job000000001',
        'SCREENING',
        '100%_Alice',
        14,
        20,
      ]),
    );
    expect(result.summary).toEqual(scope.summary);
    expect(result.groups).toEqual(scope.groups);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(applicationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [] }, job: { company: { deletedAt: null } } },
      }),
    );
  });

  it('derives exact age from latest current-stage history and excludes closed applications from stale', async () => {
    const { repository, queryRaw } = fixture();
    await repository.listApplications(new AdminApplicationsQueryDto(), NOW);
    const sql = queryRaw.mock.calls[0][0];
    expect(sql.sql).toContain(
      'sh.application_id = a.id AND sh.to_stage_id = a.current_stage_id',
    );
    expect(sql.sql).toContain(
      'ORDER BY sh.created_at DESC, sh.id DESC LIMIT 1',
    );
    expect(sql.sql).toContain('COALESCE(h.created_at, a.applied_at)');
    expect(sql.sql).toContain('floor(extract(epoch FROM');
    expect(sql.sql).toContain('/ 86400)::int AS idle_days');
    expect(sql.sql).toContain('a.withdrawn_at IS NULL AND NOT s.is_terminal');
    expect(sql.sql).toContain(
      "s.code NOT IN ('HIRED', 'REJECTED', 'WITHDRAWN')",
    );
    expect(sql.sql).not.toContain('updated_at');
    expect(
      sql.values.filter(
        (value) => value instanceof Date && value.getTime() === NOW.getTime(),
      ),
    ).toHaveLength(2);
    expect(sql.values).toEqual(
      expect.arrayContaining([
        'APPLIED',
        'SCREENING',
        'SHORTLISTED',
        'INTERVIEW',
        'OFFER',
        'HIRED',
        'REJECTED',
        'WITHDRAWN',
      ]),
    );
    expect(sql.sql).toContain('WITH ORDINALITY');
    expect(sql.sql).toContain(
      'GROUP BY company_id, company_name ORDER BY count DESC, company_id ASC LIMIT 10',
    );
    expect(sql.sql).toContain(
      'GROUP BY job_id, company_id ORDER BY count DESC, job_id ASC LIMIT 10',
    );
  });

  it('hydrates only selected IDs and preserves database order and age rather than model update time', async () => {
    const { repository, scope, applicationFindMany } = fixture();
    scope.rows = [
      { id: '2', stageEnteredAt: '2026-11-01T12:00:00Z', idleDays: 13 },
      { id: '1', stageEnteredAt: '2026-11-10T12:00:00Z', idleDays: 4 },
    ];
    scope.total = 45n;
    applicationFindMany.mockResolvedValue([
      { id: 1n, publicId: 'Apply0000001' },
      { id: 2n, publicId: 'Apply0000002' },
    ]);
    const result = await repository.listApplications(
      new AdminApplicationsQueryDto(),
      NOW,
    );
    expect(result.total).toBe(45);
    expect(
      result.items.map((item) => [
        item.publicId,
        item.idleDays,
        item.stageEnteredAt.toISOString(),
      ]),
    ).toEqual([
      ['Apply0000002', 13, '2026-11-01T12:00:00.000Z'],
      ['Apply0000001', 4, '2026-11-10T12:00:00.000Z'],
    ]);
  });

  it('rejects nonexistent/deleted selected companies instead of broadening scope', async () => {
    const { repository, companyFindMany, queryRaw } = fixture();
    companyFindMany.mockResolvedValue([]);
    await expect(
      repository.listApplications(
        Object.assign(new AdminApplicationsQueryDto(), {
          companyIds: ['Company00001'],
        }),
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(companyFindMany).toHaveBeenCalledWith({
      where: { publicId: { in: ['Company00001'] }, deletedAt: null },
      select: { publicId: true },
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rejects nonexistent/deleted selected jobs instead of broadening scope', async () => {
    const { repository, jobFindMany, queryRaw } = fixture();
    jobFindMany.mockResolvedValue([]);
    await expect(
      repository.listApplications(
        Object.assign(new AdminApplicationsQueryDto(), {
          jobIds: ['Job000000001'],
        }),
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rejects a real job outside the explicitly selected company', async () => {
    const { repository, jobFindMany, queryRaw } = fixture();
    jobFindMany.mockResolvedValue([
      { publicId: 'Job000000001', company: { publicId: 'Company00002' } },
    ]);
    await expect(
      repository.listApplications(
        Object.assign(new AdminApplicationsQueryDto(), {
          companyIds: ['Company00001'],
          jobIds: ['Job000000001'],
        }),
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
