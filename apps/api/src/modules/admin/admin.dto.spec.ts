import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminCompanyStatusDto,
  AdminJobsQueryDto,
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
    const id = '0198f4e1-7c2a-7bcd-8123-123456789abc';
    const jobs = plainToInstance(AdminJobsQueryDto, {
      companyId: id,
      status: 'PUBLISHED',
    });
    const applications = plainToInstance(AdminApplicationsQueryDto, {
      companyId: id,
      jobId: id,
      stageId: id,
    });
    expect(await validate(jobs)).toHaveLength(0);
    expect(await validate(applications)).toHaveLength(0);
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
});
