import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { EDUCATION_MIN_DEGREES } from '../types/education-min-degree.type';
import { CreateJobLocationDto } from './create-job-location.dto';
import { CreateJobSkillDto } from './create-job-skill.dto';

export class UpdateJobDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(2000)
  summary?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  description?: string;

  @IsOptional()
  @IsString()
  responsibilities?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(20000)
  requirements?: string | null;

  @IsOptional()
  @IsString()
  benefits?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  employmentType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  workplaceType?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  experienceMinMonths?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  experienceMaxMonths?: number | null;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim().toUpperCase();
    return trimmed.length === 0 ? null : trimmed;
  })
  @ValidateIf((_, value) => value != null)
  @IsIn([...EDUCATION_MIN_DEGREES])
  educationMinDegree?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsString()
  @Matches(/^\d+(?:\.\d{1,4})?$/)
  salaryMin?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsString()
  @Matches(/^\d+(?:\.\d{1,4})?$/)
  salaryMax?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(3, 3)
  salaryCurrency?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @ValidateIf((_, value) => value != null)
  @IsISO8601({ strict: true })
  applicationDeadline?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CreateJobLocationDto)
  locations?: CreateJobLocationDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateJobSkillDto)
  skills?: CreateJobSkillDto[];

  /** Interpersonal traits (not measurable skill requirements). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map((item) =>
          typeof item === 'string' ? item.trim().replace(/\s+/g, ' ') : item,
        )
      : value,
  )
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  softSkills?: string[];
}
