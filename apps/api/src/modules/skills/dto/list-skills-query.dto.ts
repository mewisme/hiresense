import { IsOptional } from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';

export class ListSkillsQueryDto {
  @IsOptional()
  @IsPublicId()
  categoryId?: string;
}
