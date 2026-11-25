'use client';

import { useTranslations } from 'next-intl';

const employmentTypes = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'INTERNSHIP',
  'TEMPORARY',
  'FREELANCE',
  'OTHER',
] as const;
const workplaceTypes = ['ONSITE', 'HYBRID', 'REMOTE'] as const;
const educationDegrees = ['HIGH_SCHOOL', 'ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'] as const;
const jobStatuses = ['DRAFT', 'PUBLISHED', 'PAUSED', 'CLOSED', 'ARCHIVED', 'SUSPENDED'] as const;
const jobVersionStatuses = ['DRAFT', 'PUBLISHED'] as const;
const recruitmentStages = [
  'APPLIED',
  'SCREENING',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFER',
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
] as const;
const processingStatuses = ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'] as const;
const roleRequestStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const;
const userStatuses = ['ACTIVE', 'DISABLED', 'PENDING_VERIFICATION', 'DELETED'] as const;
const companyStatuses = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
const membershipRoles = ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER', 'CANDIDATE'] as const;
const membershipStatuses = ['ACTIVE', 'INVITED', 'SUSPENDED', 'LEFT'] as const;
const recommendationRelevances = [
  'DIRECT_RELEVANCE',
  'ADJACENT_RELEVANCE',
  'LOW_RELEVANCE',
  'INSUFFICIENT_EVIDENCE',
] as const;
const recommendationAxes = ['DIRECT', 'TRANSFERABLE', 'UNRELATED', 'UNKNOWN'] as const;
const recommendationRequirements = [
  'SUPPORTED',
  'PARTIAL',
  'NOT_EVIDENCED',
  'CONTRADICTED',
  'UNKNOWN',
] as const;
const recommendationPhases = ['RETRIEVING', 'ASSESSING', 'COMPLETE'] as const;
const aiRunTypes = ['RESUME_PARSE', 'JOB_INTELLIGENCE', 'APPLICATION_MATCH'] as const;
const priorities = ['REQUIRED', 'PREFERRED', 'UNSPECIFIED'] as const;
const matchBands = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH'] as const;
const jobSourceFields = [
  'TITLE',
  'SUMMARY',
  'DESCRIPTION',
  'REQUIREMENTS',
  'RESPONSIBILITIES',
] as const;
const jobTextRequirementKinds = ['RESPONSIBILITY', 'DOMAIN', 'UNMAPPED'] as const;

function includes<T extends string>(values: readonly T[], value: string): value is T {
  return values.includes(value as T);
}

export function useDomainLabels(options: { showUnknownCodes?: boolean } = {}) {
  const showUnknownCodes = options.showUnknownCodes === true;
  const domainT = useTranslations('domain');
  const employmentTypeT = useTranslations('domain.employmentType');
  const workplaceTypeT = useTranslations('domain.workplaceType');
  const educationDegreeT = useTranslations('domain.educationDegree');
  const jobStatusT = useTranslations('domain.jobStatus');
  const jobVersionStatusT = useTranslations('domain.jobVersionStatus');
  const recruitmentStageT = useTranslations('domain.recruitmentStage');
  const processingStatusT = useTranslations('domain.processingStatus');
  const roleRequestStatusT = useTranslations('domain.roleRequestStatus');
  const userStatusT = useTranslations('domain.userStatus');
  const companyStatusT = useTranslations('domain.companyStatus');
  const membershipRoleT = useTranslations('domain.membershipRole');
  const membershipStatusT = useTranslations('domain.membershipStatus');
  const recommendationRelevanceT = useTranslations('domain.recommendationRelevance');
  const recommendationAxisT = useTranslations('domain.recommendationAxis');
  const recommendationRequirementT = useTranslations('domain.recommendationRequirement');
  const recommendationPhaseT = useTranslations('domain.recommendationPhase');
  const aiRunTypeT = useTranslations('domain.aiRunType');
  const priorityT = useTranslations('domain.priority');
  const matchBandT = useTranslations('domain.matchBand');
  const jobSourceFieldT = useTranslations('domain.jobSourceField');
  const jobTextRequirementKindT = useTranslations('domain.jobTextRequirementKind');

  function unknown(value: string) {
    return showUnknownCodes ? value : domainT('unknown');
  }

  return {
    employmentType: (value: string) =>
      includes(employmentTypes, value) ? employmentTypeT(value) : unknown(value),
    workplaceType: (value: string) =>
      includes(workplaceTypes, value) ? workplaceTypeT(value) : unknown(value),
    educationDegree: (value: string) =>
      includes(educationDegrees, value) ? educationDegreeT(value) : unknown(value),
    jobStatus: (value: string) =>
      includes(jobStatuses, value) ? jobStatusT(value) : unknown(value),
    jobVersionStatus: (value: string) =>
      includes(jobVersionStatuses, value) ? jobVersionStatusT(value) : unknown(value),
    recruitmentStage: (value: string, fallbackName?: string) =>
      includes(recruitmentStages, value)
        ? recruitmentStageT(value)
        : fallbackName && fallbackName !== value
          ? fallbackName
          : unknown(value),
    processingStatus: (value: string) =>
      includes(processingStatuses, value) ? processingStatusT(value) : unknown(value),
    roleRequestStatus: (value: string) =>
      includes(roleRequestStatuses, value) ? roleRequestStatusT(value) : unknown(value),
    userStatus: (value: string) =>
      includes(userStatuses, value) ? userStatusT(value) : unknown(value),
    companyStatus: (value: string) =>
      includes(companyStatuses, value) ? companyStatusT(value) : unknown(value),
    membershipRole: (value: string) =>
      includes(membershipRoles, value) ? membershipRoleT(value) : unknown(value),
    membershipStatus: (value: string) =>
      includes(membershipStatuses, value) ? membershipStatusT(value) : unknown(value),
    recommendationRelevance: (value: string) =>
      includes(recommendationRelevances, value) ? recommendationRelevanceT(value) : unknown(value),
    recommendationAxis: (value: string) =>
      includes(recommendationAxes, value) ? recommendationAxisT(value) : unknown(value),
    recommendationRequirement: (value: string) =>
      includes(recommendationRequirements, value)
        ? recommendationRequirementT(value)
        : unknown(value),
    recommendationPhase: (value: string) =>
      includes(recommendationPhases, value) ? recommendationPhaseT(value) : unknown(value),
    aiRunType: (value: string) =>
      includes(aiRunTypes, value) ? aiRunTypeT(value) : unknown(value),
    priority: (value: string) => (includes(priorities, value) ? priorityT(value) : unknown(value)),
    matchBand: (value: string) =>
      includes(matchBands, value) ? matchBandT(value) : unknown(value),
    jobSourceField: (value: string) =>
      includes(jobSourceFields, value) ? jobSourceFieldT(value) : unknown(value),
    jobTextRequirementKind: (value: string) =>
      includes(jobTextRequirementKinds, value) ? jobTextRequirementKindT(value) : unknown(value),
  };
}
