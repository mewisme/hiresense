import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class ConfirmInterviewDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  scheduleRevision!: number;
}
