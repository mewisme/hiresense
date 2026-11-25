import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';
import { toStringArray } from '../../jobs/dto/job-search-filters.dto';

export const APPLICATION_STAGE_CODES = [
  'APPLIED',
  'SCREENING',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFER',
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export const applicationQueryArray = (value: unknown) => {
  const values = toStringArray(value);
  return values ? [...new Set(values)].sort() : undefined;
};

export class ApplicationListQueryDto {
  @IsOptional()
  @Transform(({ value }) => applicationQueryArray(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  companyIds?: string[];

  @IsOptional()
  @Transform(({ value }) => applicationQueryArray(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId({ each: true })
  jobIds?: string[];

  @IsOptional()
  @Transform(({ value }) => applicationQueryArray(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsIn(APPLICATION_STAGE_CODES, { each: true })
  stageCodes?: string[];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  appliedFrom?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  appliedBefore?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @IsIn([20, 50])
  limit = 20;

  @IsOptional()
  @IsIn(['APPLIED_AT', 'MATCH_SCORE'])
  sortBy: 'APPLIED_AT' | 'MATCH_SCORE' = 'APPLIED_AT';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection: 'asc' | 'desc' = 'desc';
}

export class CandidateApplicationsQueryDto extends ApplicationListQueryDto {
  @IsOptional()
  @IsIn(['APPLIED_AT'])
  declare sortBy: 'APPLIED_AT';
}

export function assertApplicationDateRange(
  query: Pick<ApplicationListQueryDto, 'appliedFrom' | 'appliedBefore'>,
): void {
  for (const value of [query.appliedFrom, query.appliedBefore]) {
    if (
      value &&
      (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ||
        !Number.isFinite(Date.parse(value)))
    ) {
      throw new BadRequestException('Application dates must be ISO instants');
    }
  }
  if (
    query.appliedFrom &&
    query.appliedBefore &&
    Date.parse(query.appliedFrom) >= Date.parse(query.appliedBefore)
  ) {
    throw new BadRequestException('appliedFrom must precede appliedBefore');
  }
}
