import type { ResumeIntelligenceProductView } from '@hiresense/types';

export interface CandidateProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string | null;
  headline: string | null;
  summary: string | null;
  city: string | null;
  region: string | null;
  countryCode: string | null;
  timezone: string;
  experienceMonthsDeclared: number | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
}

export interface PublicJobListItem {
  id: string;
  slug: string;
  status: string;
  firstPublishedAt: string | null;
  company: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    websiteUrl: string | null;
    headquartersAddress?: string | null;
  };
  version: {
    id: string;
    versionNo: number;
    title: string;
    summary: string | null;
    description: string;
    employmentType: string | null;
    workplaceType: string | null;
    experienceMinMonths: number | null;
    experienceMaxMonths: number | null;
    educationMinDegree: string | null;
    salaryMin: string | null;
    salaryMax: string | null;
    salaryCurrency: string | null;
    applicationDeadline?: string | null;
    publishedAt: string | null;
    locations?: Array<{
      displayName: string;
      city: string | null;
      region: string | null;
      countryCode: string | null;
    }>;
    skills: Array<{
      skillId: string;
      name: string;
      importance: number;
      isRequired: boolean;
      weight: string;
      minExperienceMonths: number | null;
    }>;
  };
}

export interface CandidateApplicationListItem {
  id: string;
  jobId: string;
  appliedAt: string;
  withdrawnAt: string | null;
  currentStage: { id: string; code: string; name: string };
  job: { id: string; slug: string; status: string; company: { id: string; name: string } };
  jobVersion: {
    id: string;
    title: string;
    summary: string | null;
    employmentType: string | null;
    workplaceType: string | null;
  };
}

export interface ResumeListItem {
  id: string;
  name: string;
  isDefault: boolean;
  currentVersionId: string | null;
  currentVersion: {
    id: string;
    versionNo: number;
    createdAt: string;
    file: { originalFilename: string; sizeBytes: string };
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResumeParseRunItem {
  id: string;
  status: string;
  detectedLanguage: string | null;
  errorMessage: string | null;
  pipeline: { code: string; semanticVersion: string };
  result: { intelligence: ResumeIntelligenceProductView | null } | null;
}

export interface CandidateJobRecommendationItem extends PublicJobListItem {
  recommendation: {
    score: number | null;
    status: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';
    components: Array<{ code: string; score: number | null; status: string; weight: string }>;
    explanation: {
      matchedRequiredSkills: Array<{ name: string; evidence: string | null }>;
      missingRequiredSkills: string[];
      requiredSkillSummary: { matched: number; missing: number; total: number };
      experience: { status: string; knownMonths: number; requiredMinMonths: number | null };
      education: { status: string; highestDegree: string | null; requiredMinDegree: string | null };
      semanticScore: number | null;
    };
    warnings: string[];
    meaning: string;
  };
}

export interface CandidateJobRecommendationsResponse {
  generatedAt: string;
  formulaVersion: string;
  source: {
    resume: { id: string; name: string; isDefault: boolean };
    resumeVersion: { id: string; versionNo: number; isCurrent: boolean };
    resumeParseRun: { id: string; pipeline: { id: string; code: string; semanticVersion: string } };
    hybridPipeline: { id: string; code: string; semanticVersion: string };
    embeddingProfile: {
      provider: string;
      model: string;
      revision: string;
      device: string;
      dtype: string;
      outputDimension: number;
      maxLength: number;
      normalized: boolean;
      configHash: string;
    } | null;
    stale: boolean;
    staleWarnings: string[];
  };
  filters: {
    employmentType: string | null;
    workplaceType: string | null;
    location: string | null;
    industryId: string | null;
  };
  filterOptions: { industries: Array<{ id: string; name: string }> };
  pool: { limit: number; eligibleTotal: number; rankedTotal: number; truncated: boolean };
  items: CandidateJobRecommendationItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  warnings: string[];
}
