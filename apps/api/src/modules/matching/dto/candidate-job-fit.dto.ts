import { IsPublicId } from '../../../common/validation/is-public-id.validator';

export class CandidateJobFitRequestDto {
  @IsPublicId()
  resumeVersionId!: string;
}
