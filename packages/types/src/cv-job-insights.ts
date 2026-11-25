import type { JobRequirementPriority } from './ai-runtime.js';

export type CvJobInsightsStatus =
  | 'NOT_REQUESTED'
  | 'WAITING_FOR_CV'
  | 'UNAVAILABLE'
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'FAILED';

export type CvJobInsightCode =
  | 'REQUIREMENT_SUPPORTED'
  | 'DIRECT_WORK'
  | 'TRANSFERABLE_WORK'
  | 'REQUIREMENT_PARTIAL'
  | 'NOT_SHOWN'
  | 'VERIFY_CONFLICT'
  | 'INSUFFICIENT_CONTEXT';

export type CvJobInsightTarget =
  | { kind: 'REQUIREMENT'; text: string; priority: JobRequirementPriority }
  | { kind: 'AXIS'; axis: 'role' | 'responsibilities' | 'domain' };

export interface CvJobInsightCitation {
  source: 'RESUME' | 'JOB';
  quote: string;
}

export interface CvJobInsight {
  code: CvJobInsightCode;
  target: CvJobInsightTarget;
  citations: CvJobInsightCitation[];
}

export type CvJobInsightsNotice = 'REFERENCE_ONLY' | 'SOURCE_LIMITED' | 'NO_SUPPORTED_STRENGTHS';

export interface CvJobInsightsView {
  id: string | null;
  jobVersionId: string;
  resumeVersionId: string;
  completedAt: string | null;
  status: CvJobInsightsStatus;
  strengths: CvJobInsight[];
  relatedStrengths: CvJobInsight[];
  clarifications: CvJobInsight[];
  coverage: 'COMPLETE' | 'LIMITED';
  notices: CvJobInsightsNotice[];
  canRetry: boolean;
}

export type CvJobRequirementInsightStatus =
  'SUPPORTED' | 'PARTIAL' | 'NOT_EVIDENCED' | 'CONTRADICTED' | 'UNKNOWN';

export interface RecruiterCvJobRequirementInsight {
  text: string;
  priority: JobRequirementPriority;
  status: CvJobRequirementInsightStatus;
  citations: CvJobInsightCitation[];
}

export interface RecruiterCvJobInsightsView extends CvJobInsightsView {
  requirements: RecruiterCvJobRequirementInsight[];
  canRequest: boolean;
}
