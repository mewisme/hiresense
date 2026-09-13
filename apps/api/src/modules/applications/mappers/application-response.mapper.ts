import type {
  Prisma,
  RecruitmentStage,
} from '../../../generated/prisma/client';

type ApplicationWithPublicRelations = Prisma.ApplicationGetPayload<{
  include: {
    job: { select: { publicId: true } };
    jobVersion: { select: { publicId: true } };
    candidateProfile: { select: { publicId: true } };
    resumeVersion: { select: { publicId: true } };
  };
}>;

export function toApplicationResponse(
  application: ApplicationWithPublicRelations,
  currentStage: RecruitmentStage,
) {
  return {
    id: application.publicId,
    jobId: application.job.publicId,
    jobVersionId: application.jobVersion.publicId,
    candidateProfileId: application.candidateProfile.publicId,
    resumeVersionId: application.resumeVersion.publicId,
    source: application.source,
    coverLetter: application.coverLetter,
    appliedAt: application.appliedAt,
    withdrawnAt: application.withdrawnAt,
    currentStage: {
      id: currentStage.publicId,
      code: currentStage.code,
      name: currentStage.name,
      ordinal: currentStage.ordinal,
      isTerminal: currentStage.isTerminal,
      terminalOutcome: currentStage.terminalOutcome,
    },
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };
}
