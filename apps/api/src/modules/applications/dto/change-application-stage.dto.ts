import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsPublicId } from '../../../common/validation/is-public-id.validator';

export class ChangeApplicationStageDto {
  @IsPublicId()
  stageId!: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}
