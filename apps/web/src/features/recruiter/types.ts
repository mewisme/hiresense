export interface RecruiterProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string | null;
  jobTitle: string | null;
}

export interface CompanyDetail {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  websiteUrl: string | null;
  headquartersAddress: string | null;
  companySizeMin: number | null;
  companySizeMax: number | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  industries: Array<{
    id: string;
    name: string;
    normalizedName: string;
  }>;
}

export interface CompanyProfileValue {
  name: string;
  description: string;
  websiteUrl: string;
  headquartersAddress: string;
  companySizeMin: string;
  companySizeMax: string;
  industries: string[];
}

export interface CompanyMembershipItem {
  id: string;
  role: string;
  status: string;
  company: CompanyDetail;
}

export interface CompanyMemberDetail {
  company: CompanyDetail;
  membership: {
    id: string;
    role: string;
    status: string;
    joinedAt: string | null;
  };
}

export interface ManagedJobListItem {
  id: string;
  slug: string;
  status: string;
  currentPublishedVersionId: string | null;
  currentDraftVersion: {
    id: string;
    versionNo: number;
    versionStatus: string;
    title: string;
    summary: string | null;
  } | null;
  currentPublishedVersion: {
    id: string;
    versionNo: number;
    versionStatus: string;
    title: string;
    summary: string | null;
  } | null;
}

export interface SkillOption {
  id: string;
  name: string;
  normalizedName: string;
}

export interface JobLocationValue {
  displayName: string;
  city: string;
  region: string;
  countryCode: string;
}

export interface JobSkillValue {
  skillId: string;
  isRequired: boolean;
}

export interface JobFormValue {
  title: string;
  summary: string;
  description: string;
  responsibilities: string;
  requirements: string;
  benefits: string;
  employmentType: string;
  workplaceType: string;
  experienceMinMonths: string;
  experienceMaxMonths: string;
  educationMinDegree: string;
  salaryMin: string;
  salaryMax: string;
  salaryCurrency: string;
  applicationDeadline: string;
  locations: JobLocationValue[];
  skills: JobSkillValue[];
}

export interface JobVersionDetail {
  id: string;
  versionNo: number;
  versionStatus: string;
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  requirements: string | null;
  benefits: string | null;
  employmentType: string | null;
  workplaceType: string | null;
  experienceMinMonths: number | null;
  experienceMaxMonths: number | null;
  educationMinDegree: string | null;
  salaryMin: string | null;
  salaryMax: string | null;
  salaryCurrency: string | null;
  applicationDeadline: string | null;
  locations: Array<{
    id: string;
    displayName: string;
    city: string | null;
    region: string | null;
    countryCode: string | null;
    ordinal: number;
  }>;
  skills: Array<{
    id: string;
    skillId: string;
    name: string;
    importance: number;
    isRequired: boolean;
    weight: string;
    minExperienceMonths: number | null;
  }>;
}

export interface ManagedJobDetail {
  id: string;
  slug: string;
  status: string;
  currentPublishedVersionId: string | null;
  firstPublishedAt: string | null;
  closedAt: string | null;
  currentDraftVersion: JobVersionDetail | null;
  currentPublishedVersion: JobVersionDetail | null;
  versions: Array<{
    id: string;
    versionNo: number;
    versionStatus: string;
    title: string;
    summary: string | null;
    publishedAt: string | null;
    createdAt: string;
  }>;
}

export interface JobIntelligenceRun {
  id: string;
  jobVersionId: string;
  status: string;
  pipeline: { code: string; semanticVersion: string };
  sourceHash: string;
  dictionaryHash: string;
  output: {
    version: '1';
    detectedLanguage: string | null;
    skills: Array<{
      skillId: string;
      matchedText: string;
      priority: 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
      evidence: { sourceField: string; text: string };
      confidence: number;
    }>;
    experience: {
      minMonths: number;
      maxMonths: number | null;
      priority: 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
      evidence: { sourceField: string; text: string };
      confidence: number;
    } | null;
    education: {
      minimumDegree: string;
      rawDegree: string;
      priority: 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
      evidence: { sourceField: string; text: string };
      confidence: number;
    } | null;
    textRequirements: Array<{
      kind: 'RESPONSIBILITY' | 'DOMAIN' | 'UNMAPPED';
      text: string;
      priority: 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
      evidence: { sourceField: string; text: string };
      confidence: number;
    }>;
    warnings: string[];
  } | null;
  detectedLanguage: string | null;
  warnings: string[] | null;
  startedAt: string | null;
  completedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  stale: boolean;
  reused?: boolean;
}

export interface RecruitmentStageOption {
  id: string;
  code: string;
  name: string;
  ordinal: number;
  isTerminal: boolean;
  terminalOutcome: string | null;
}

export type RecruiterRankingWarning =
  | 'NO_MATCH_RESULT'
  | 'INCOMPATIBLE_PIPELINE'
  | 'MATCH_INCOMPLETE'
  | 'STALE_JOB_VERSION'
  | 'STALE_RESUME_PARSE'
  | 'COMPONENT_UNAVAILABLE'
  | 'COMPONENT_UNKNOWN';

export interface RecruiterApplicationListItem {
  id: string;
  jobId: string;
  jobVersionId: string;
  appliedAt: string;
  withdrawnAt: string | null;
  currentStage: { id: string; code: string; name: string };
  candidate: {
    id: string;
    fullName: string;
    headline: string | null;
    city: string | null;
    region: string | null;
    countryCode: string | null;
    experienceMonthsDeclared: number | null;
  };
  jobVersion: { id: string; versionNo: number; title: string };
  resumeVersion: {
    id: string;
    versionNo: number;
    resume: { id: string; name: string };
  };
  ranking: {
    rankable: boolean;
    score: number | null;
    matchRunId: string | null;
    pipelineCode: string | null;
    pipelineVersion: string | null;
    completedAt: string | null;
    warnings: RecruiterRankingWarning[];
    evidenceSummary: {
      requiredSkills: {
        matched: number;
        partial: number;
        missing: number;
        unknown: number;
        total: number;
      };
    } | null;
  };
}

export interface RecruiterApplicationsResponse {
  items: RecruiterApplicationListItem[];
  jobVersions: Array<{
    id: string;
    versionNo: number;
    versionStatus: string;
    title: string;
    publishedAt: string | null;
  }>;
  ranking: {
    enabled: boolean;
    jobVersionId: string | null;
    pipelineCode: string;
    sortDirection: 'asc' | 'desc';
  };
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface RecruiterAnalyticsResponse {
  generatedAt: string;
  company: { id: string; name: string };
  window: {
    days: number;
    timezone: string;
    startAt: string;
    endAt: string;
    semantics: 'CALENDAR_DAYS_IN_TIMEZONE_THROUGH_NOW';
  };
  summary: {
    activeJobs: number;
    expiringSoonJobs: number;
    applicationsReceived: number;
    hiresCompleted: number;
    medianTimeToHireHours: number | null;
  };
  stages: Array<{
    id: string;
    code: string;
    name: string;
    ordinal: number;
    isTerminal: boolean;
    terminalOutcome: string | null;
    currentCount: number;
    reachedCount: number;
    conversionRate: number;
    medianTimeToStageHours: number | null;
  }>;
  matchScores: {
    analyzedCount: number;
    unscoredCount: number;
    bands: Array<{
      code: 'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH';
      minInclusive: number;
      maxExclusive: number | null;
      count: number;
    }>;
  };
  commonMissingRequirements: Array<{ skillId: string; name: string; applicationCount: number }>;
  processingFailures: Array<{
    operation: 'JOB_INTELLIGENCE' | 'MATCHING';
    failedCount: number;
    latestFailureAt: string | null;
  }>;
  privacy: { aggregateOnly: boolean; candidateIdentityIncluded: boolean };
  cache: { enabled: boolean; reason: string };
}
