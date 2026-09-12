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

export type JobRequirementPriority = 'REQUIRED' | 'PREFERRED' | 'UNSPECIFIED';
export type JobIntelligenceSourceField =
  'TITLE' | 'SUMMARY' | 'DESCRIPTION' | 'REQUIREMENTS' | 'RESPONSIBILITIES';
export type JobIntelligenceDegree =
  'HIGH_SCHOOL' | 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE';
export type JobTextRequirementKind = 'RESPONSIBILITY' | 'DOMAIN' | 'UNMAPPED';

export interface JobIntelligenceSkillDictionaryItem {
  id: string;
  name: string;
  normalizedName: string;
}

export interface JobIntelligenceSkillAliasItem {
  skillId: string;
  alias: string;
}

export interface JobIntelligenceV1Request {
  title: string;
  summary?: string | null;
  description: string;
  requirements?: string | null;
  responsibilities?: string | null;
  skills: JobIntelligenceSkillDictionaryItem[];
  aliases: JobIntelligenceSkillAliasItem[];
}

export interface JobRequirementEvidence {
  sourceField: JobIntelligenceSourceField;
  text: string;
}

export interface JobIntelligenceSkillRequirement {
  skillId: string;
  matchedText: string;
  priority: JobRequirementPriority;
  evidence: JobRequirementEvidence;
  confidence: number;
}

export interface JobIntelligenceExperienceRequirement {
  minMonths: number;
  maxMonths: number | null;
  priority: JobRequirementPriority;
  evidence: JobRequirementEvidence;
  confidence: number;
}

export interface JobIntelligenceEducationRequirement {
  minimumDegree: JobIntelligenceDegree;
  rawDegree: string;
  priority: JobRequirementPriority;
  evidence: JobRequirementEvidence;
  confidence: number;
}

export interface JobIntelligenceTextRequirement {
  kind: JobTextRequirementKind;
  text: string;
  priority: JobRequirementPriority;
  evidence: JobRequirementEvidence;
  confidence: number;
}

export interface JobIntelligenceV1Response {
  version: '1';
  detectedLanguage: string | null;
  skills: JobIntelligenceSkillRequirement[];
  experience: JobIntelligenceExperienceRequirement | null;
  education: JobIntelligenceEducationRequirement | null;
  textRequirements: JobIntelligenceTextRequirement[];
  warnings: string[];
}

export type EmbeddingTask = 'generic' | 'retrieval_query' | 'retrieval_document';

export interface EmbeddingRequest {
  texts: string[];
  task?: EmbeddingTask;
}

export interface EmbeddingProfileIdentity {
  provider: string;
  model: string;
  revision: string;
  device: string;
  dtype: string;
  outputDimension: number;
  maxLength: number;
  normalized: boolean;
  configHash: string;
}

export interface EmbeddingItem {
  inputHash: string;
  vector: number[];
}

export interface EmbeddingResponse {
  profile: EmbeddingProfileIdentity;
  task: EmbeddingTask;
  embeddings: EmbeddingItem[];
}

export type SemanticRequirementKind = 'SKILL' | 'RESPONSIBILITY' | 'DOMAIN' | 'OTHER';
export type SemanticEvidenceKind =
  'SKILL' | 'RESPONSIBILITY' | 'EXPERIENCE' | 'SECTION' | 'SUMMARY' | 'OTHER';
export type SemanticMatchStatus = 'MATCHED' | 'PARTIAL' | 'UNKNOWN' | 'MISSING';

export interface SemanticRequirement {
  id: string;
  text: string;
  kind: SemanticRequirementKind;
}

export interface SemanticEvidence {
  id: string;
  text: string;
  kind: SemanticEvidenceKind;
}

export interface SemanticMatchRequest {
  requirements: SemanticRequirement[];
  evidence: SemanticEvidence[];
  matchedThreshold?: number;
  partialThreshold?: number;
}

export interface SemanticMatchedEvidence extends SemanticEvidence {
  inputHash: string;
}

export interface SemanticMatchResult {
  requirementId: string;
  requirementInputHash: string;
  status: SemanticMatchStatus;
  similarity: number | null;
  normalizedScore: number | null;
  evidence: SemanticMatchedEvidence | null;
}

export interface SemanticMatchResponse {
  profile: EmbeddingProfileIdentity;
  thresholds: { matched: number; partial: number };
  results: SemanticMatchResult[];
}
