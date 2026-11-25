import { Transform } from 'class-transformer';
import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';
import { toStringArray } from '../../jobs/dto/job-search-filters.dto';
import type { RecommendationGenerationInput } from '../candidate-job-recommendations.service';

function trimOptional(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : value;
}

/** Generation accepts retrieval preferences only; pagination is a cached read concern. */
export class CreateCandidateRecommendationRunDto implements RecommendationGenerationInput {
  @IsOptional()
  @IsPublicId()
  resumeVersionId?: string;

  @IsOptional()
  @Transform(({ value }) => trimOptional(value))
  @IsString()
  @MaxLength(64)
  employmentType?: string;

  @IsOptional()
  @Transform(({ value }) => trimOptional(value))
  @IsString()
  @MaxLength(64)
  workplaceType?: string;

  @IsOptional()
  @IsPublicId()
  locationId?: string;

  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @IsPublicId('each')
  industryId?: string[];
}
