import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

/** `name` is required: a string sets a custom name, null resets to automatic. */
export class UpdateResumeNameDto {
  @ValidateIf((dto: UpdateResumeNameDto) => dto.name !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string | null;
}
