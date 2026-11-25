import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';
import { toStringArray } from '../../jobs/dto/job-search-filters.dto';
import { NOTIFICATION_EVENT_TYPES } from '../notification-event.input';

const arrayParam = (value: unknown) => {
  const values = toStringArray(value);
  return values ? [...new Set(values)].sort() : undefined;
};

export class NotificationsQueryDto {
  @IsOptional()
  @IsIn(['all', 'candidate', 'recruiter', 'admin'])
  workspace?: 'all' | 'candidate' | 'recruiter' | 'admin' = 'all';

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  companyIds?: string[];

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  jobIds?: string[];

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsIn(NOTIFICATION_EVENT_TYPES, { each: true })
  types?: string[];

  @IsOptional()
  @IsIn(['ALL', 'UNREAD', 'READ'])
  readStatus: 'ALL' | 'UNREAD' | 'READ' = 'ALL';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}

export class NotificationsReadAllDto {
  @IsOptional()
  @IsIn(['candidate', 'recruiter', 'admin'])
  workspace?: 'candidate' | 'recruiter' | 'admin';

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  companyIds?: string[];

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  jobIds?: string[];

  @IsOptional()
  @Transform(({ value }) => arrayParam(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsIn(NOTIFICATION_EVENT_TYPES, { each: true })
  types?: string[];

  @IsISO8601({ strict: true })
  before!: string;
}

export class UpdateNotificationLocaleDto {
  @IsIn(['vi', 'en'])
  locale!: 'vi' | 'en';
}

export class UpdateNotificationPreferencesDto {
  @IsIn(['candidate', 'recruiter', 'admin'])
  workspace!: 'candidate' | 'recruiter' | 'admin';

  @IsOptional()
  @IsPublicId()
  companyId?: string;

  @IsOptional()
  @IsPublicId()
  jobId?: string;

  @IsOptional()
  pushEnabled?: boolean | null;

  @IsOptional()
  emailEnabled?: boolean | null;

  @IsOptional()
  follow?: boolean | null;

  @IsOptional()
  operationsEnabled?: boolean;
}
