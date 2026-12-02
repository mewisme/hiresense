import type {
  DatePrecision,
  DegreeLevel,
  EmploymentType,
  ResumeProfile,
} from './resume-profile.js';

export type AiRunStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';

export interface AiRequestMetadata {
  requestId?: string;
  /** Aborts in-flight inference when the owning run loses its claim. */
  signal?: AbortSignal;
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
  employmentType?: EmploymentType | null;
  startDate: string;
  startDatePrecision?: DatePrecision | null;
  endDate: string | null;
  endDatePrecision?: DatePrecision | null;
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
  degreeLevel?: DegreeLevel | null;
  fieldOfStudy: string | null;
  rawDateRange?: string | null;
  startDate: string | null;
  startDatePrecision?: DatePrecision | null;
  endDate: string | null;
  endDatePrecision?: DatePrecision | null;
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
  warnings: string[];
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

export interface ResumeTextPageSpan {
  page: number;
  start: number;
  end: number;
}

export interface ResumeProfileV2Request extends ResumeIntelligenceV2Request {
  pages?: ResumeTextPageSpan[];
  links?: string[];
}

export interface ResumeProfileV2Response {
  intelligence: ResumeIntelligenceV2Response;
  profile: ResumeProfile;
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
  /** Interpersonal trait: reported as a soft skill, never a requirement. */
  isSoft?: boolean;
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

/** A soft skill mentioned by a job; it has no requirement priority. */
export type JobIntelligenceSoftSkill = Omit<JobIntelligenceSkillRequirement, 'priority'>;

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
  softSkills: JobIntelligenceSoftSkill[];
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
  matchedThreshold: number;
  partialThreshold: number;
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
