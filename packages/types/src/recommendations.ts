import type { AiRunStatus } from './ai-runtime.js';

export type RecommendationRelevance =
  'DIRECT_RELEVANCE' | 'ADJACENT_RELEVANCE' | 'LOW_RELEVANCE' | 'INSUFFICIENT_EVIDENCE';
export type RecommendationAxisStatus = 'DIRECT' | 'TRANSFERABLE' | 'UNRELATED' | 'UNKNOWN';
export type RecommendationRequirementStatus =
  'SUPPORTED' | 'PARTIAL' | 'NOT_EVIDENCED' | 'CONTRADICTED' | 'UNKNOWN';
export type RecommendationRequirementPriority = 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
export interface RecommendationEvidenceUnit {
  id: string;
  kind: 'ROLE' | 'RESPONSIBILITY' | 'PROJECT' | 'SKILL' | 'EXPERIENCE' | 'EDUCATION' | 'CONTEXT';
  sourceField:
    'rawText' | 'title' | 'summary' | 'description' | 'responsibilities' | 'requirements';
  text: string;
}
export interface RecommendationRequirementUnit {
  id: string;
  kind: 'SKILL' | 'EXPERIENCE' | 'EDUCATION' | 'OTHER';
  text: string;
  priority: RecommendationRequirementPriority;
  jobUnitId: string;
}
export interface RecommendationCitation {
  source: 'RESUME' | 'JOB';
  unitId: string;
  quote: string;
}
export interface RecommendationAxisJudgment {
  status: RecommendationAxisStatus;
  citations: RecommendationCitation[];
}
export interface RecommendationLlmProfile {
  provider: string;
  model: string;
  revision: string;
  device: string;
  dtype: string;
  configHash: string;
  promptVersion: string;
  schemaVersion: string;
  maxContextLength: number;
  maxNewTokens: number;
  temperature: 0;
}
export interface RecommendationProfileResponse {
  state: string;
  configuredFingerprint: string;
  profile: RecommendationLlmProfile | null;
}
export interface RecommendationPairAssessmentRequest {
  version: '1';
  resumeParseRunId: string;
  jobVersionId: string;
  inputHash: string;
  resumeEvidence: RecommendationEvidenceUnit[];
  jobEvidence: RecommendationEvidenceUnit[];
  requirements: RecommendationRequirementUnit[];
  sourceCoverage: { totalResumeUnits: number; totalJobUnits: number; totalRequirements: number };
}
export interface RecommendationPairAssessmentResponse {
  version: '1';
  resumeParseRunId: string;
  jobVersionId: string;
  inputHash: string;
  profile: RecommendationLlmProfile;
  role: RecommendationAxisJudgment;
  responsibilities: RecommendationAxisJudgment;
  domain: RecommendationAxisJudgment;
  requirements: Array<{
    requirementId: string;
    status: RecommendationRequirementStatus;
    citations: RecommendationCitation[];
  }>;
  context: {
    omittedResumeUnits: number;
    omittedJobUnits: number;
    omittedRequirements: number;
    selectedResumeUnitIds: string[];
    selectedJobUnitIds: string[];
    selectedRequirementIds: string[];
  };
  warnings: string[];
}
export interface RecommendationCoverage {
  eligibleTotal: number;
  indexedTotal: number;
  retrievedTotal: number;
  assessedTotal: number;
  assessmentFailedTotal: number;
  rankedTotal: number;
  truncated: boolean;
}
export interface CandidateRecommendationRunView {
  id: string;
  status: AiRunStatus;
  phase: 'RETRIEVING' | 'ASSESSING' | 'COMPLETE';
  completion: 'COMPLETE' | 'PARTIAL' | null;
  source: {
    resume: { id: string; name: string; isDefault: boolean };
    resumeVersion: { id: string; versionNo: number; isCurrent: boolean };
    staleWarnings: string[];
  };
  filters: {
    employmentType: string | null;
    workplaceType: string | null;
    locationId: string | null;
    industryId: string[];
  };
  filterOptions: { industries: Array<{ id: string; name: string }> };
  coverage: RecommendationCoverage;
  stale: boolean;
  staleReasons: string[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  error: { code: string; message: string } | null;
  warnings: string[];
}
export interface RecommendationPublicCitation {
  source: 'RESUME' | 'JOB';
  quote: string;
}
export interface RecommendationPublicAxis {
  status: RecommendationAxisStatus;
  citations: RecommendationPublicCitation[];
}
export type RecommendationPublicAssessment =
  | {
      state: 'PROVISIONAL';
      relevance: null;
      explanation: null;
      warnings: string[];
    }
  | {
      state: 'ASSESSED';
      relevance: 'DIRECT_RELEVANCE' | 'ADJACENT_RELEVANCE';
      explanation: {
        role: RecommendationPublicAxis;
        responsibilities: RecommendationPublicAxis;
        domain: RecommendationPublicAxis;
        requirements: Array<{
          text: string;
          priority: RecommendationRequirementPriority;
          status: RecommendationRequirementStatus;
          citations: RecommendationPublicCitation[];
        }>;
      };
      warnings: string[];
    };
export type CandidateRecommendationItem<TJob> = TJob & {
  recommendation: RecommendationPublicAssessment;
};
export interface CandidateRecommendationItemsResponse<TJob> {
  runId: string;
  status: AiRunStatus;
  mode: 'PROVISIONAL' | 'ASSESSED';
  items: CandidateRecommendationItem<TJob>[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  coverage: RecommendationCoverage;
  warnings: string[];
}
