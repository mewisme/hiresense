import type { AiRunStatus, ResumeIntelligenceProductView } from './ai-runtime.js';

export interface MatchScoreBreakdown {
  skills: number;
  experience: number;
  education: number;
  semantic?: number;
}

export interface MatchResult {
  overallScore: number;
  breakdown: MatchScoreBreakdown;
  matchedSkills: string[];
  missingSkills: string[];
  version: string;
}

export type MatchRunStatus = AiRunStatus;
export type MatchSkillStatus = 'MATCHED' | 'PARTIAL' | 'UNKNOWN' | 'MISSING';
export type MatchSkillSignal = 'EXACT' | 'SEMANTIC';
export type MatchAnalysisKind = 'BASELINE' | 'SEMANTIC' | 'HYBRID' | 'OTHER';

export interface MatchComponentExplanation {
  status: string | null;
  formulaVersion: string | null;
  configuredWeight: number | null;
  effectiveWeight: number | null;
  semantic: {
    matchedThreshold: number | null;
    partialThreshold: number | null;
    evaluatedCount: number;
    matchedCount: number;
    partialCount: number;
    unknownCount: number;
  } | null;
  experience: {
    requiredMinMonths: number | null;
    preferredMaxMonths: number | null;
    knownExperienceMonths: number | null;
    experienceMonthsSource: string | null;
  } | null;
  education: {
    requiredMinDegree: string | null;
    highestDegree: string | null;
  } | null;
}

export interface MatchAnalysisWarning {
  code: 'COMPONENT_UNKNOWN' | 'COMPONENT_UNAVAILABLE';
  componentCode: string;
}

export interface MatchSemanticModelIdentity {
  provider: string;
  model: string;
  revision: string;
  outputDimension: number;
  configHash: string;
}

export interface ApplicationMatchRunResponse {
  id: string;
  applicationId: string;
  resumeParseRunId: string;
  jobVersionId: string;
  pipelineVersionId: string;
  status: MatchRunStatus;
  overallScore: number | null;
  startedAt: string | null;
  completedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  pipeline: {
    id: string;
    code: string;
    pipelineType: string;
    semanticVersion: string;
    codeRevision: string | null;
  };
  explainability: {
    kind: MatchAnalysisKind;
    scoreMeaning: 'DECISION_SUPPORT_FIT';
    semanticModel: MatchSemanticModelIdentity | null;
    warnings: MatchAnalysisWarning[];
  };
  resumeParseRun: {
    id: string;
    pipelineVersionId: string;
    status: string;
    detectedLanguage: string | null;
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    intelligence: ResumeIntelligenceProductView | null;
  };
  components: Array<{
    id: string;
    code: string;
    rawScore: number | null;
    weight: number;
    weightedScore: number | null;
    details: unknown;
    explanation: MatchComponentExplanation;
  }>;
  skills: Array<{
    id: string;
    status: MatchSkillStatus;
    signal: MatchSkillSignal;
    similarityScore: number | null;
    evidenceText: string | null;
    requirement: {
      jobVersionSkillId: string;
      skillId: string;
      name: string;
      normalizedName: string;
      importance: string;
      isRequired: boolean;
      weight: string;
      minExperienceMonths: number | null;
    };
    resumeSkill: {
      id: string;
      skillId: string;
      name: string;
      normalizedName: string;
      confidence: string | null;
    } | null;
  }>;
}
