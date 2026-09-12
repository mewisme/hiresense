import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CancelInterviewDto } from './dto/cancel-interview.dto';
import { CreateInterviewDto } from './dto/create-interview.dto';

describe('Interview DTOs', () => {
  it('accepts an ISO schedule with an IANA timezone', async () => {
    const dto = plainToInstance(CreateInterviewDto, {
      startsAt: '2026-09-14T02:00:00.000Z',
      endsAt: '2026-09-14T03:00:00.000Z',
      timezone: ' Asia/Ho_Chi_Minh ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.timezone).toBe('Asia/Ho_Chi_Minh');
  });

  it('rejects invalid dates and timezones', async () => {
    const dto = plainToInstance(CreateInterviewDto, {
      startsAt: 'tomorrow',
      endsAt: 'later',
      timezone: 'Vietnam/Saigonish',
    });
    expect((await validate(dto)).length).toBeGreaterThanOrEqual(3);
  });

  it('trims an optional cancellation reason', async () => {
    const dto = plainToInstance(CancelInterviewDto, {
      reason: '  Candidate unavailable  ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.reason).toBe('Candidate unavailable');
  });
});
