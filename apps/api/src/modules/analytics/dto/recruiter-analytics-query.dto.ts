import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { IsIanaTimeZone } from '../../../common/validation/is-iana-timezone.validator';

export const RECRUITER_ANALYTICS_WINDOWS = [7, 30, 90] as const;
export type RecruiterAnalyticsWindowDays =
  (typeof RECRUITER_ANALYTICS_WINDOWS)[number];

export class RecruiterAnalyticsQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 30 : Number(value)))
  @IsInt()
  @IsIn(RECRUITER_ANALYTICS_WINDOWS)
  days: RecruiterAnalyticsWindowDays = 30;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsIanaTimeZone()
  timezone = 'UTC';
}
