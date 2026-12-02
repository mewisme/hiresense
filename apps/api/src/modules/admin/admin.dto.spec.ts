import 'reflect-metadata';
import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompanyOwnerDto,
  AdminCompanyStatusDto,
  AdminJobStatusDto,
  AdminJobsQueryDto,
  AdminRecruitersQueryDto,
  AdminRecruiterRequestDecisionDto,
  AdminUserStatusDto,
  AdminUsersQueryDto,
} from './admin.dto';

describe('Admin DTOs', () => {
  it('applies safe pagination defaults', async () => {
    const dto = plainToInstance(AdminUsersQueryDto, {});
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
  });

  describe('eligible recruiter query', () => {
    it('inherits pagination defaults and normalizes search', async () => {
      const defaults = plainToInstance(AdminRecruitersQueryDto, {});
      expect(await validate(defaults)).toHaveLength(0);
      expect(defaults).toMatchObject({ page: 1, limit: 20 });

      const query = plainToInstance(AdminRecruitersQueryDto, {
        page: '2',
        limit: '100',
        q: '  recruiter@example.com  ',
      });
      expect(await validate(query)).toHaveLength(0);
      expect(query).toMatchObject({
        page: 2,
        limit: 100,
        q: 'recruiter@example.com',
      });

      const emptySearch = plainToInstance(AdminRecruitersQueryDto, {
        q: ' \t ',
      });
      expect(await validate(emptySearch)).toHaveLength(0);
      expect(emptySearch.q).toBeUndefined();

      const maxSearch = plainToInstance(AdminRecruitersQueryDto, {
        q: `  ${'a'.repeat(100)}  `,
      });
      expect(await validate(maxSearch)).toHaveLength(0);
      expect(maxSearch.q).toHaveLength(100);
    });

    it.each<[string, unknown]>([
      ['page', 0],
      ['page', '1.5'],
      ['page', 'invalid'],
      ['limit', 0],
      ['limit', 101],
      ['limit', '1.5'],
      ['q', 'a'.repeat(101)],
      ['q', 123],
      ['q', ['search']],
    ])('rejects invalid %s value %j', async (property, value) => {
      const dto = plainToInstance(AdminRecruitersQueryDto, {
        [property]: value,
      });
      expect((await validate(dto)).map((error) => error.property)).toContain(
        property,
      );
    });
  });

  describe('company owner mutation', () => {
    const assignment = {
      newOwnerUserId: 'Public000001',
      expectedOwnerUserIds: [],
      confirmation: 'ASSIGN_OWNER',
      reason: '  Assign operational ownership  ',
    };

    it('accepts an empty expected owner set with omitted action', async () => {
      const dto = plainToInstance(AdminCompanyOwnerDto, assignment);
      expect(await validate(dto)).toHaveLength(0);
      expect(dto.expectedOwnerUserIds).toEqual([]);
      expect(dto.previousOwnerAction).toBeUndefined();
      expect(dto.reason).toBe('Assign operational ownership');
    });

    it.each(['KEEP_AS_RECRUITER', 'REMOVE_COMPANY_ACCESS'])(
      'accepts explicit transfer action %s and a complete owner set',
      async (previousOwnerAction) => {
        const dto = plainToInstance(AdminCompanyOwnerDto, {
          ...assignment,
          expectedOwnerUserIds: ['Public000002', 'Public000003'],
          confirmation: 'TRANSFER_OWNER',
          previousOwnerAction,
        });
        expect(await validate(dto)).toHaveLength(0);
        expect(dto.expectedOwnerUserIds).toEqual([
          'Public000002',
          'Public000003',
        ]);
        expect(dto.previousOwnerAction).toBe(previousOwnerAction);
      },
    );

    it.each<[string, unknown]>([
      ['newOwnerUserId', undefined],
      ['newOwnerUserId', null],
      ['newOwnerUserId', 'invalid'],
      ['newOwnerUserId', 123],
      ['newOwnerUserId', ' Public000001'],
      ['expectedOwnerUserIds', undefined],
      ['expectedOwnerUserIds', null],
      ['expectedOwnerUserIds', 'Public000002'],
      ['expectedOwnerUserIds', ['Public000002', 'Public000002']],
      ['expectedOwnerUserIds', ['Public000002', 'invalid']],
      ['expectedOwnerUserIds', [null]],
      ['previousOwnerAction', null],
      ['previousOwnerAction', ''],
      ['previousOwnerAction', 'KEEP'],
      ['previousOwnerAction', 'keep_as_recruiter'],
      ['confirmation', undefined],
      ['confirmation', null],
      ['confirmation', 'TRANSFER'],
      ['confirmation', 'assign_owner'],
      ['reason', undefined],
      ['reason', null],
      ['reason', 123],
      ['reason', '  ab  '],
      ['reason', '   '],
      ['reason', 'a'.repeat(501)],
    ])('rejects invalid %s value %j', async (property, value) => {
      const dto = plainToInstance(AdminCompanyOwnerDto, {
        ...assignment,
        [property]: value,
      });
      expect((await validate(dto)).map((error) => error.property)).toContain(
        property,
      );
    });

    it.each([3, 500])(
      'accepts a trimmed reason of length %s',
      async (length) => {
        const dto = plainToInstance(AdminCompanyOwnerDto, {
          ...assignment,
          reason: `  ${'a'.repeat(length)}  `,
        });
        expect(await validate(dto)).toHaveLength(0);
        expect(dto.reason).toHaveLength(length);
      },
    );
  });

  it('validates AI run filters and pagination', async () => {
    const dto = plainToInstance(AdminAiRunsQueryDto, {
      page: '2',
      limit: '50',
      status: 'FAILED',
      type: 'RESUME_PARSE',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(50);
  });

  it('rejects unsupported admin filters', async () => {
    const dto = plainToInstance(AdminAiRunsQueryDto, {
      status: 'BROKEN',
      type: 'VECTOR',
    });
    expect((await validate(dto)).length).toBe(2);
  });

  it('accepts scoped job and application inspection filters', async () => {
    const id = 'Public000001';
    const jobs = plainToInstance(AdminJobsQueryDto, {
      companyId: id,
      status: 'PUBLISHED',
    });
    const applications = plainToInstance(AdminApplicationsQueryDto, {
      companyIds: [id],
      jobIds: [id],
      stageCodes: ['SCREENING'],
    });
    expect(await validate(jobs)).toHaveLength(0);
    expect(await validate(applications)).toHaveLength(0);
  });

  it.each([
    'APPLIED',
    'SCREENING',
    'SHORTLISTED',
    'INTERVIEW',
    'OFFER',
    'HIRED',
    'REJECTED',
    'WITHDRAWN',
  ])('accepts system application stage %s', async (stageCode) => {
    expect(
      await validate(
        plainToInstance(AdminApplicationsQueryDto, { stageCodes: [stageCode] }),
      ),
    ).toHaveLength(0);
  });

  it.each([
    { stageCodes: ['UNKNOWN'] },
    { stageCodes: ['Public000001'] },
    { stageCode: 'APPLIED' },
    { companyId: 'Public000001' },
    { jobId: 'Public000001' },
    { stageId: 'Public000001' },
    { limit: 10 },
    { idleDays: 0 },
    { idleDays: 91 },
    { idleDays: 1.5 },
    { staleOnly: 'yes' },
    { sortBy: 'MATCH_SCORE' },
    { appliedFrom: 'yesterday' },
  ])('rejects obsolete or invalid stage filters %j', async (input) => {
    expect(
      (
        await validate(plainToInstance(AdminApplicationsQueryDto, input), {
          whitelist: true,
          forbidNonWhitelisted: true,
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('normalizes repeated application filters and operational age without coercing invalid booleans', async () => {
    const dto = plainToInstance(AdminApplicationsQueryDto, {
      companyIds: ['Company00002', 'Company00001', 'Company00002'],
      jobIds: 'Job000000001',
      stageCodes: ['SCREENING', 'APPLIED', 'SCREENING'],
      q: ' Alice ',
      page: '2',
      limit: '50',
      idleDays: '14',
      staleOnly: 'true',
      appliedFrom: '2026-11-01T00:00:00Z',
      appliedBefore: '2026-11-14T00:00:00Z',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({
      companyIds: ['Company00001', 'Company00002'],
      jobIds: ['Job000000001'],
      stageCodes: ['APPLIED', 'SCREENING'],
      q: 'Alice',
      page: 2,
      limit: 50,
      idleDays: 14,
      staleOnly: true,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
    });
    expect(plainToInstance(AdminApplicationsQueryDto, {})).toMatchObject({
      page: 1,
      limit: 20,
      idleDays: 7,
      staleOnly: false,
    });
    const falseFilter = plainToInstance(AdminApplicationsQueryDto, {
      staleOnly: 'false',
    });
    expect(await validate(falseFilter)).toHaveLength(0);
    expect(falseFilter.staleOnly).toBe(false);
  });

  it('validates explicit user status confirmation and trims reason', async () => {
    const dto = plainToInstance(AdminUserStatusDto, {
      status: 'DISABLED',
      confirmation: 'DISABLE',
      reason: '  support request  ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.reason).toBe('support request');
  });

  it('rejects unsupported user status controls', async () => {
    const dto = plainToInstance(AdminUserStatusDto, {
      status: 'DELETED',
      confirmation: 'DELETE',
      reason: 'x',
    });
    expect((await validate(dto)).length).toBe(3);
  });

  it('validates explicit company suspension confirmation and reason', async () => {
    const dto = plainToInstance(AdminCompanyStatusDto, {
      status: 'SUSPENDED',
      confirmation: 'SUSPEND',
      reason: '  operational review  ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.reason).toBe('operational review');
  });

  it('validates admin job status moderation actions', async () => {
    const valid = plainToInstance(AdminJobStatusDto, {
      action: 'SUSPEND',
      reason: 'Policy violation',
    });
    expect(await validate(valid)).toHaveLength(0);

    const invalid = plainToInstance(AdminJobStatusDto, {
      action: 'INVALID_ACTION',
    });
    expect((await validate(invalid)).length).toBeGreaterThan(0);
  });

  it('accepts valid audit event filters', async () => {
    const dto = plainToInstance(AdminAuditEventsQueryDto, {
      action: 'ADMIN_USER_DISABLED',
      actorId: 'Public000001',
      entityType: 'USER',
      from: '2026-01-01',
      to: '2026-12-31',
      page: '2',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.action).toBe('ADMIN_USER_DISABLED');
    expect(dto.actorId).toBe('Public000001');
    expect(dto.entityType).toBe('USER');
    expect(dto.page).toBe(2);
  });

  it('rejects invalid audit event filters', async () => {
    const badFrom = plainToInstance(AdminAuditEventsQueryDto, { from: 'bad' });
    expect((await validate(badFrom)).length).toBeGreaterThan(0);
    const badActor = plainToInstance(AdminAuditEventsQueryDto, {
      actorId: 'invalid',
    });
    expect((await validate(badActor)).length).toBeGreaterThan(0);
  });
});

describe('AdminRecruiterRequestDecisionDto', () => {
  const base = {
    decision: 'APPROVED',
    confirmation: 'APPROVE',
    reason: 'Verified company details',
  };

  it('requires the reviewed revision', async () => {
    const missing = plainToInstance(AdminRecruiterRequestDecisionDto, base);
    expect((await validate(missing)).length).toBeGreaterThan(0);
    const ok = plainToInstance(AdminRecruiterRequestDecisionDto, {
      ...base,
      expectedRevision: 1,
    });
    expect(await validate(ok)).toHaveLength(0);
  });

  it.each([0, -1, 1.5, '2', null])(
    'rejects expectedRevision %j',
    async (expectedRevision) => {
      const dto = plainToInstance(AdminRecruiterRequestDecisionDto, {
        ...base,
        expectedRevision,
      });
      expect((await validate(dto)).length).toBeGreaterThan(0);
    },
  );
});
