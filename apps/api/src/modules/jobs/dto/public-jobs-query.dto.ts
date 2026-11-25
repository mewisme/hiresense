import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { PagedJobSearchQueryDto } from './job-search-filters.dto';

export class PublicJobsQueryDto extends PagedJobSearchQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || undefined : value,
  )
  @IsIn(['latest', 'oldest'])
  sort: 'latest' | 'oldest' = 'latest';
}
