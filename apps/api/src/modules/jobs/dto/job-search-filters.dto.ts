import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';

export function toStringArray(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const raw: unknown[] = Array.isArray(value) ? value : [value];
  const values = raw.flatMap((item) =>
    typeof item === 'string' ? item.split(',') : [item],
  );
  const cleaned = values
    .map((item) => (typeof item === 'string' ? item.trim() : item))
    .filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    );
  return cleaned.length > 0 ? cleaned : undefined;
}

export class JobSearchFiltersDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsPublicId()
  companyId?: string;

  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @IsPublicId('each')
  industryId?: string[];

  @IsOptional()
  @IsPublicId()
  locationId?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(64)
  employmentType?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(64)
  workplaceType?: string;

  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @IsPublicId('each')
  skillId?: string[];

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(0)
  @Max(600)
  experienceMinMonths?: number;

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(0)
  @Max(600)
  experienceMaxMonths?: number;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || undefined : value,
  )
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  salaryCurrency?: string;

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  salaryMin?: number;
}

/** Both bounds/currency checks shared by the public and candidate job lists. */
export function assertValidJobSearchFilters(
  filters: JobSearchFiltersDto,
): void {
  if (
    filters.experienceMinMonths !== undefined &&
    filters.experienceMaxMonths !== undefined &&
    filters.experienceMinMonths > filters.experienceMaxMonths
  )
    throw new BadRequestException(
      'experienceMinMonths must be less than or equal to experienceMaxMonths',
    );
  if (filters.salaryMin !== undefined && !filters.salaryCurrency)
    throw new BadRequestException(
      'salaryCurrency is required when salaryMin is provided',
    );
}

export class PagedJobSearchQueryDto extends JobSearchFiltersDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 1 : Number(value)))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 20 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}
