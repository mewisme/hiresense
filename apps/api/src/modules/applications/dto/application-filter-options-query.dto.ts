import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';
import { toStringArray } from '../../jobs/dto/job-search-filters.dto';

function selectedIds(value: unknown): string[] | undefined {
  const values = toStringArray(value);
  return values ? [...new Set(values)].sort() : undefined;
}

export class ApplicationFilterOptionsQueryDto {
  @IsIn(['COMPANY', 'JOB'])
  kind!: 'COMPANY' | 'JOB';

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Transform(({ value }) => selectedIds(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId('each')
  companyIds?: string[];

  @IsOptional()
  @Transform(({ value }) => selectedIds(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsPublicId('each')
  ids?: string[];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}
