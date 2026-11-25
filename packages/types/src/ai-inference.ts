/** Technical contracts between the Node backend and the local Python inference/PDF tool service. */

export interface InferenceMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LocalGenerationRequest {
  messages: InferenceMessage[];
  /** Continuation of the last assistant turn; not a new role. */
  assistantPrefix?: string;
  jsonSchema?: Record<string, unknown>;
  maxNewTokens: number;
  temperature: number;
  timeoutMs: number;
}

export interface LocalModelIdentity {
  provider: 'huggingface';
  model: string;
  revision: string;
  device: string;
  dtype: string;
  configHash: string;
  maxContextLength: number;
  decoder: { algorithm: string; dependency: string; version: string };
}

export type LocalFinishReason = 'stop' | 'length' | 'timeout' | 'cancelled' | 'unknown';

export interface LocalGenerationResponse {
  text: string;
  tokensGenerated: number | null;
  finishReason: LocalFinishReason;
  identity: LocalModelIdentity;
}

export interface LocalTokenCountRequest {
  messages: InferenceMessage[];
  assistantPrefix?: string;
}

export interface LocalTokenCountResponse {
  tokens: number;
  identity: LocalModelIdentity;
}

export interface LocalModelProfileResponse {
  state: 'DISABLED' | 'UNINITIALIZED' | 'LOADING' | 'READY' | 'FAILED';
  configuredFingerprint: string;
  profile: LocalModelIdentity | null;
}

/** Local-model budgets owned by the AI service (`GET /v2/limits`); the backend only consumes them. */
export interface LocalLimitsResponse {
  llm: { maxNewTokens: number; temperature: number; timeoutMs: number };
  ocr: { timeoutMs: number };
}

/** Raw per-page native text; the backend normalises, joins and offsets it. */
export interface PdfNativeTextResponse {
  pageCount: number;
  warnings: string[];
  pages: Array<{ page: number; text: string }>;
  links: string[];
  hasImages: boolean;
}

export interface PdfImageManifest {
  /** `largest`: the biggest image of its page (most stream data, first on ties). */
  images: Array<{
    page: number;
    imageIndex: number;
    width: number;
    height: number;
    largest: boolean;
  }>;
}

export interface PdfOcrResponse {
  text: string;
  provider: string;
  warnings: string[];
  pages: Array<{ page: number; text: string }>;
}
