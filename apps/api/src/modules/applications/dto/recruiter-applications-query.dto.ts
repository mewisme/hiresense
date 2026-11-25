import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';
import { ApplicationListQueryDto } from './application-list-query.dto';

export class RecruiterApplicationsQueryDto extends ApplicationListQueryDto {
  @IsOptional()
  @IsPublicId()
  jobVersionId?: string;
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(0)
  @Max(100)
  minScore?: number;

  @IsOptional()
  @IsIn(['ALL', 'UNSEEN', 'SEEN'])
  viewStatus: 'ALL' | 'UNSEEN' | 'SEEN' = 'ALL';
}
