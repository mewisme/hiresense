import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const RECRUITER_APPLICATION_SORTS = [
  'APPLIED_AT',
  'MATCH_SCORE',
] as const;
export const RECRUITER_APPLICATION_SORT_DIRECTIONS = ['asc', 'desc'] as const;

export type RecruiterApplicationSort =
  (typeof RECRUITER_APPLICATION_SORTS)[number];
export type RecruiterApplicationSortDirection =
  (typeof RECRUITER_APPLICATION_SORT_DIRECTIONS)[number];

export class RecruiterApplicationsQueryDto {
  @IsOptional()
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @IsUUID()
  jobVersionId?: string;

  @IsOptional()
  @IsIn(RECRUITER_APPLICATION_SORTS)
  sortBy: RecruiterApplicationSort = 'APPLIED_AT';

  @IsOptional()
  @IsIn(RECRUITER_APPLICATION_SORT_DIRECTIONS)
  sortDirection: RecruiterApplicationSortDirection = 'desc';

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
