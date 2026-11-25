import { IsBoolean } from 'class-validator';

export class UpdateJobPreferencesDto {
  @IsBoolean()
  activityLearningEnabled!: boolean;
}
