import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RecruiterAnalyticsQueryDto } from './recruiter-analytics-query.dto';

describe('RecruiterAnalyticsQueryDto', () => {
  it('accepts supported windows and valid IANA timezones', async () => {
    const dto = plainToInstance(RecruiterAnalyticsQueryDto, {
      days: '90',
      timezone: 'Asia/Bangkok',
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto).toMatchObject({ days: 90, timezone: 'Asia/Bangkok' });
  });

  it('rejects unsupported windows and invalid timezones', async () => {
    const dto = plainToInstance(RecruiterAnalyticsQueryDto, {
      days: '14',
      timezone: 'Mars/Olympus',
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property).sort()).toEqual([
      'days',
      'timezone',
    ]);
  });
});
