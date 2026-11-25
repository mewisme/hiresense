import type {
  InferenceMessage,
  LocalFinishReason,
  LocalModelIdentity,
} from '@hiresense/types';

export type AiCapability = 'pdf' | 'ocr' | 'llm' | 'embeddings';
export type InferencePurpose = 'resume' | 'profile' | 'recommendation' | 'ocr';
export type InferenceTarget = 'local' | 'openai-compatible' | 'anthropic';

export interface RemoteModelIdentity {
  provider: 'openai-compatible' | 'anthropic';
  model: string;
  revision: string;
  device: 'remote';
  dtype: 'api';
  configHash: string;
  maxContextLength: number;
  decoder: { algorithm: string; dependency: string; version: string };
}

export type InferenceModelIdentity = LocalModelIdentity | RemoteModelIdentity;

export interface OcrExecutionIdentity {
  provider: string;
  model: string | null;
  revision: string | null;
  configHash: string;
}

/**
 * Remote-only PDF attachment. Lives in memory for one document run; never
 * forwarded to the local AI service. `pageCount`/`sourceTextTokens` only feed
 * the token reservation and never reach the wire.
 */
export interface RemotePdfDocument {
  filename: 'resume.pdf';
  mediaType: 'application/pdf';
  base64Data: string;
  pageCount: number;
  sourceTextTokens: number;
}

export interface InferenceAttemptRequest {
  messages: InferenceMessage[];
  assistantPrefix?: string;
  jsonSchema?: Record<string, unknown>;
  maxNewTokens: number;
  temperature: number;
  document?: RemotePdfDocument;
  timeoutMs: number;
}

export interface InferenceGenerationPlan {
  purpose: Exclude<InferencePurpose, 'ocr'>;
  buildRequest: (
    target: InferenceTarget,
    profile: InferenceModelIdentity,
    remainingMs: number,
  ) => Promise<InferenceAttemptRequest>;
}

export interface InferenceGenerationResult {
  text: string;
  tokensGenerated: number | null;
  finishReason: LocalFinishReason;
  identity: InferenceModelIdentity;
  target: InferenceTarget;
}

export interface TokenCountInput {
  target: InferenceTarget;
  purpose: Exclude<InferencePurpose, 'ocr'>;
  messages: InferenceMessage[];
  document?: RemotePdfDocument;
  assistantPrefix?: string;
  jsonSchema?: Record<string, unknown>;
}

export interface InferenceProfileResponse {
  state: 'DISABLED' | 'UNINITIALIZED' | 'LOADING' | 'READY' | 'FAILED';
  configuredFingerprint: string;
  profile: InferenceModelIdentity | null;
}

export type RemoteContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: 'image/png'; data: Uint8Array };

export interface RemoteChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | RemoteContentPart[];
}
