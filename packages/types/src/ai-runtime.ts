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

export interface ResumeIntelligenceV2Response {
  version: '2';
  detectedLanguage: string | null;
  sections: ResumeIntelligenceSection[];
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
