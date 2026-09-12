import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminAiRunsQueryDto, AdminUsersQueryDto } from './admin.dto';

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
});
