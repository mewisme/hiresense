import 'reflect-metadata';
import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApplyJobDto } from './dto/apply-job.dto';
import { ChangeApplicationStageDto } from './dto/change-application-stage.dto';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';

const PUBLIC_ID = 'Public000001';

describe('Application DTOs', () => {
  it('accepts valid ApplyJobDto and trims coverLetter', async () => {
    const dto = plainToInstance(ApplyJobDto, {
      resumeVersionId: PUBLIC_ID,
      coverLetter: '  Hello recruiter  ',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.coverLetter).toBe('Hello recruiter');
  });

  it('normalizes blank coverLetter to null', async () => {
    const dto = plainToInstance(ApplyJobDto, {
      resumeVersionId: PUBLIC_ID,
      coverLetter: '   ',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.coverLetter).toBeNull();
  });

  it('rejects invalid resume version public ID', async () => {
    const dto = plainToInstance(ApplyJobDto, {
      resumeVersionId: 'not-a-uuid',
    });

    expect((await validate(dto)).length).toBeGreaterThan(0);
  });

  it('uses recruiter query defaults', async () => {
    const dto = plainToInstance(RecruiterApplicationsQueryDto, {});

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
    expect(dto.sortBy).toBe('APPLIED_AT');
    expect(dto.sortDirection).toBe('desc');
  });

  it('transforms recruiter pagination strings to numbers', async () => {
    const dto = plainToInstance(RecruiterApplicationsQueryDto, {
      stageId: PUBLIC_ID,
      page: '2',
      limit: '50',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(50);
  });

  it('rejects invalid pagination bounds', async () => {
    const dto = plainToInstance(RecruiterApplicationsQueryDto, {
      page: '0',
      limit: '51',
    });

    expect((await validate(dto)).length).toBe(2);
  });

  it('accepts version-scoped match score ranking', async () => {
    const dto = plainToInstance(RecruiterApplicationsQueryDto, {
      jobVersionId: PUBLIC_ID,
      sortBy: 'MATCH_SCORE',
      sortDirection: 'asc',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.jobVersionId).toBe(PUBLIC_ID);
    expect(dto.sortBy).toBe('MATCH_SCORE');
    expect(dto.sortDirection).toBe('asc');
  });

  it('rejects unsupported recruiter sort values', async () => {
    const dto = plainToInstance(RecruiterApplicationsQueryDto, {
      sortBy: 'AUTO_REJECT',
      sortDirection: 'random',
    });

    expect((await validate(dto)).length).toBe(2);
  });

  it('accepts minScore and rejects out-of-range minScore', async () => {
    const ok = plainToInstance(RecruiterApplicationsQueryDto, {
      minScore: '70',
    });
    expect(await validate(ok)).toHaveLength(0);
    expect(ok.minScore).toBe(70);
    const empty = plainToInstance(RecruiterApplicationsQueryDto, {});
    expect(await validate(empty)).toHaveLength(0);
    expect(empty.minScore).toBeUndefined();
    const bad = plainToInstance(RecruiterApplicationsQueryDto, {
      minScore: '101',
    });
    expect((await validate(bad)).length).toBeGreaterThan(0);
  });

  it('trims stage change note', async () => {
    const dto = plainToInstance(ChangeApplicationStageDto, {
      stageId: PUBLIC_ID,
      note: '  Passed screening  ',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.note).toBe('Passed screening');
  });

  it('normalizes blank stage change note to null', async () => {
    const dto = plainToInstance(ChangeApplicationStageDto, {
      stageId: PUBLIC_ID,
      note: '   ',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.note).toBeNull();
  });
});
