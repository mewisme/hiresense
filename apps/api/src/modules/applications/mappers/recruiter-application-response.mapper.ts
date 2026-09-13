import { Prisma } from '../../../generated/prisma/client';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../../matching/constants/matching.constants';
import type { RecruiterApplicationListRecord } from '../repositories/applications.repository';

type RecruiterApplicationDetail = Prisma.ApplicationGetPayload<{
  include: {
    candidateProfile: true;
    job: { include: { company: true } };
    jobVersion: {
      include: {
        skills: { include: { skill: true } };
      };
    };
    resumeVersion: { include: { resume: true } };
    currentStage: true;
  };
}>;

type RecruiterApplicationHistory = Prisma.ApplicationStageHistoryGetPayload<{
  include: {
    fromStage: true;
    toStage: true;
    changedBy: { select: { publicId: true; email: true } };
  };
}>;

function toStageResponse(
  stage: RecruiterApplicationListRecord['currentStage'],
) {
  return {
    id: stage.publicId,
    code: stage.code,
    name: stage.name,
    ordinal: stage.ordinal,
    isTerminal: stage.isTerminal,
    terminalOutcome: stage.terminalOutcome,
  };
}

export function toRecruiterApplicationListItemResponse(
  application: RecruiterApplicationListRecord,
) {
  const ranking = toRankingResponse(application);
  return {
    id: application.publicId,
    jobId: application.job.publicId,
    jobVersionId: application.jobVersion.publicId,
    resumeVersionId: application.resumeVersion.publicId,
    source: application.source,
    appliedAt: application.appliedAt,
    withdrawnAt: application.withdrawnAt,
    currentStage: toStageResponse(application.currentStage),
    candidate: {
      id: application.candidateProfile.publicId,
      fullName: application.candidateProfile.fullName,
      headline: application.candidateProfile.headline,
      city: application.candidateProfile.city,
      region: application.candidateProfile.region,
      countryCode: application.candidateProfile.countryCode,
      experienceMonthsDeclared:
        application.candidateProfile.experienceMonthsDeclared,
    },
    jobVersion: {
      id: application.jobVersion.publicId,
      versionNo: application.jobVersion.versionNo,
      title: application.jobVersion.title,
    },
    resumeVersion: {
      id: application.resumeVersion.publicId,
      versionNo: application.resumeVersion.versionNo,
      resume: {
        id: application.resumeVersion.resume.publicId,
        name: application.resumeVersion.resume.name,
      },
    },
    ranking,
  };
}

function toRankingResponse(application: RecruiterApplicationListRecord) {
  const run = application.currentMatchRun;
  const latestParseRunId = application.resumeVersion.parseRuns[0]?.id ?? null;
  const warnings: Array<
    | 'NO_MATCH_RESULT'
    | 'INCOMPATIBLE_PIPELINE'
    | 'MATCH_INCOMPLETE'
    | 'STALE_JOB_VERSION'
    | 'STALE_RESUME_PARSE'
    | 'COMPONENT_UNAVAILABLE'
    | 'COMPONENT_UNKNOWN'
  > = [];
  if (!run) warnings.push('NO_MATCH_RESULT');
  else {
    if (run.pipelineVersion.code !== MATCHING_HYBRID_PIPELINE_CODE)
      warnings.push('INCOMPATIBLE_PIPELINE');
    if (run.status !== 'SUCCEEDED' || run.overallScore == null)
      warnings.push('MATCH_INCOMPLETE');
    if (run.jobVersionId !== application.jobVersionId)
      warnings.push('STALE_JOB_VERSION');
    if (!latestParseRunId || run.resumeParseRunId !== latestParseRunId)
      warnings.push('STALE_RESUME_PARSE');
    for (const component of run.components) {
      if (
        !component.details ||
        typeof component.details !== 'object' ||
        Array.isArray(component.details)
      )
        continue;
      const status = (component.details as Record<string, unknown>).status;
      if (
        status === 'UNAVAILABLE' &&
        !warnings.includes('COMPONENT_UNAVAILABLE')
      )
        warnings.push('COMPONENT_UNAVAILABLE');
      else if (status === 'UNKNOWN' && !warnings.includes('COMPONENT_UNKNOWN'))
        warnings.push('COMPONENT_UNKNOWN');
    }
  }
  const blocking = warnings.some(
    (warning) =>
      warning === 'NO_MATCH_RESULT' ||
      warning === 'INCOMPATIBLE_PIPELINE' ||
      warning === 'MATCH_INCOMPLETE' ||
      warning === 'STALE_JOB_VERSION' ||
      warning === 'STALE_RESUME_PARSE',
  );
  return {
    rankable: !!run && !blocking,
    score:
      run && !blocking && run.overallScore != null
        ? Number(run.overallScore)
        : null,
    matchRunId: run?.publicId ?? null,
    pipelineCode: run?.pipelineVersion.code ?? null,
    pipelineVersion: run?.pipelineVersion.semanticVersion ?? null,
    completedAt: run?.completedAt ?? null,
    warnings,
    evidenceSummary:
      run && !blocking ? toRequiredSkillEvidenceSummary(run) : null,
  };
}

function toRequiredSkillEvidenceSummary(
  run: NonNullable<RecruiterApplicationListRecord['currentMatchRun']>,
) {
  const summary = { matched: 0, partial: 0, missing: 0, unknown: 0, total: 0 };
  for (const result of run.skillResults) {
    if (!result.jobVersionSkill.isRequired) continue;
    summary.total += 1;
    if (result.status === 'MATCHED') summary.matched += 1;
    else if (result.status === 'PARTIAL') summary.partial += 1;
    else if (result.status === 'MISSING') summary.missing += 1;
    else summary.unknown += 1;
  }
  return { requiredSkills: summary };
}

export function toRecruiterApplicationDetailResponse(
  application: RecruiterApplicationDetail,
  history: RecruiterApplicationHistory[],
) {
  return {
    id: application.publicId,
    jobId: application.job.publicId,
    jobVersionId: application.jobVersion.publicId,
    resumeVersionId: application.resumeVersion.publicId,
    source: application.source,
    coverLetter: application.coverLetter,
    appliedAt: application.appliedAt,
    withdrawnAt: application.withdrawnAt,
    currentStage: toStageResponse(application.currentStage),
    candidate: {
      id: application.candidateProfile.publicId,
      fullName: application.candidateProfile.fullName,
      phone: application.candidateProfile.phone,
      headline: application.candidateProfile.headline,
      summary: application.candidateProfile.summary,
      city: application.candidateProfile.city,
      region: application.candidateProfile.region,
      countryCode: application.candidateProfile.countryCode,
      timezone: application.candidateProfile.timezone,
      experienceMonthsDeclared:
        application.candidateProfile.experienceMonthsDeclared,
      portfolioUrl: application.candidateProfile.portfolioUrl,
      githubUrl: application.candidateProfile.githubUrl,
      linkedinUrl: application.candidateProfile.linkedinUrl,
    },
    company: {
      id: application.job.company.publicId,
      name: application.job.company.name,
      slug: application.job.company.slug,
    },
    job: {
      id: application.job.publicId,
      slug: application.job.slug,
      status: application.job.status,
    },
    jobVersion: {
      id: application.jobVersion.publicId,
      versionNo: application.jobVersion.versionNo,
      versionStatus: application.jobVersion.versionStatus,
      title: application.jobVersion.title,
      summary: application.jobVersion.summary,
      description: application.jobVersion.description,
      responsibilities: application.jobVersion.responsibilities,
      benefits: application.jobVersion.benefits,
      employmentType: application.jobVersion.employmentType,
      workplaceType: application.jobVersion.workplaceType,
      experienceMinMonths: application.jobVersion.experienceMinMonths,
      experienceMaxMonths: application.jobVersion.experienceMaxMonths,
      salaryMin: application.jobVersion.salaryMin?.toString() ?? null,
      salaryMax: application.jobVersion.salaryMax?.toString() ?? null,
      salaryCurrency: application.jobVersion.salaryCurrency,
      publishedAt: application.jobVersion.publishedAt,
      skills: application.jobVersion.skills.map((item) => ({
        skillId: item.skill.publicId,
        name: item.skill.name,
        importance: item.importance,
        isRequired: item.isRequired,
        weight: item.weight.toString(),
        minExperienceMonths: item.minExperienceMonths,
      })),
    },
    resumeVersion: {
      id: application.resumeVersion.publicId,
      versionNo: application.resumeVersion.versionNo,
      resume: {
        id: application.resumeVersion.resume.publicId,
        name: application.resumeVersion.resume.name,
      },
    },
    history: history.map((item) => ({
      id: item.id.toString(),
      fromStage: item.fromStage
        ? {
            id: item.fromStage.publicId,
            code: item.fromStage.code,
            name: item.fromStage.name,
          }
        : null,
      toStage: {
        id: item.toStage.publicId,
        code: item.toStage.code,
        name: item.toStage.name,
      },
      changedBy: item.changedBy
        ? {
            id: item.changedBy.publicId,
            email: item.changedBy.email,
          }
        : null,
      note: item.note,
      createdAt: item.createdAt,
    })),
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };
}
