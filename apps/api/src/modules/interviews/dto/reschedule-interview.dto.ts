import { Transform } from 'class-transformer';
import { IsISO8601, IsString, MaxLength } from 'class-validator';
import { IsIanaTimeZone } from '../../../common/validation/is-iana-timezone.validator';

export class RescheduleInterviewDto {
  @IsISO8601({ strict: true })
  startsAt!: string;

  @IsISO8601({ strict: true })
  endsAt!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(128)
  @IsIanaTimeZone()
  timezone!: string;
}
