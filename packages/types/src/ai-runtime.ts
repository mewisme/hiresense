export type AiRunStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';

export type AiErrorCategory =
  'INVALID_INPUT' | 'INVALID_RESPONSE' | 'TIMEOUT' | 'UNAVAILABLE' | 'INTERNAL';

export interface AiModelIdentity {
  provider: string;
  model: string;
  revision: string;
  dimension: number | null;
  dtype: string | null;
  configHash: string;
}

export interface AiDerivedOutputIdentity {
  sourceType: string;
  sourceId: string;
  sourceVersion: string;
  pipelineCode: string;
  pipelineVersion: string;
  configHash: string;
  model: AiModelIdentity | null;
}

export interface AiRequestMetadata {
  requestId?: string;
}

export interface AiEvidenceSpan {
  text: string;
  start: number | null;
  end: number | null;
  page: number | null;
}

export interface ResumeIntelligenceSection {
  code: string;
  title: string | null;
  text: string;
  evidence: AiEvidenceSpan[];
}

export interface ResumeIntelligenceSkillDictionaryItem {
  id: string;
  name: string;
  normalizedName: string;
}

export interface ResumeIntelligenceSkillAliasItem {
  skillId: string;
  alias: string;
}

export interface ResumeIntelligenceV2Request {
  text: string;
  referenceDate: string;
  skills: ResumeIntelligenceSkillDictionaryItem[];
  aliases: ResumeIntelligenceSkillAliasItem[];
}

export interface ResumeIntelligenceSkill {
  skillId: string;
  matchedText: string;
  evidenceText: string;
  confidence: number;
}

export interface ResumeIntelligenceExperience {
  companyName: string | null;
  jobTitle: string | null;
  startDate: string;
  endDate: string | null;
  isCurrent: boolean;
  description: string | null;
  responsibilities: string[];
  rawDateRange: string;
  experienceMonths: number;
  ordinal: number;
  confidence: number;
}

export interface ResumeIntelligenceEducation {
  institutionName: string | null;
  degree: string | null;
  fieldOfStudy: string | null;
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  ordinal: number;
  confidence: number;
}

export interface ResumeExperienceSummary {
  summedMonths: number;
  uniqueMonths: number;
}

export interface ResumeIntelligenceProductView {
  sections: ResumeIntelligenceSection[];
  experiences: ResumeIntelligenceExperience[];
  educations: ResumeIntelligenceEducation[];
  experienceSummary: ResumeExperienceSummary;
}

export interface ResumeIntelligenceV2Response {
  version: '2';
  detectedLanguage: string | null;
  sections: ResumeIntelligenceSection[];
  skills: ResumeIntelligenceSkill[];
  experiences: ResumeIntelligenceExperience[];
  educations: ResumeIntelligenceEducation[];
  experienceSummary: ResumeExperienceSummary;
  warnings: string[];
}

export interface EmbeddingInput {
  id: string;
  text: string;
}

export interface EmbeddingRequest {
  inputs: EmbeddingInput[];
  model?: string;
  dimension?: number;
}

export interface EmbeddingVector {
  id: string;
  values: number[];
}

export interface EmbeddingResponse {
  model: AiModelIdentity;
  normalized: boolean;
  vectors: EmbeddingVector[];
}

export interface SemanticTextInput {
  id: string;
  text: string;
}

export interface SemanticSimilarityRequest {
  query: SemanticTextInput;
  candidates: SemanticTextInput[];
  model?: string;
}

export interface SemanticSimilarityScore {
  candidateId: string;
  similarity: number;
}

export interface SemanticSimilarityResponse {
  model: AiModelIdentity;
  scores: SemanticSimilarityScore[];
}
