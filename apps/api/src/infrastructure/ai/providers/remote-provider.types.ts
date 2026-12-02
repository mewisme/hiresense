import type { LocalFinishReason } from '@hiresense/types';
import type {
  AiReasoningEffort,
  AiStructuredOutput,
} from '../../../config/ai.config';
import type { RemoteChatMessage, RemotePdfDocument } from '../inference.types';
import type { RemoteLabel } from '../remote-http.client';

/** Endpoint-level settings a remote chat call needs (subset of ai.llm/ai.ocr remote). */
export interface RemoteChatEndpoint {
  baseUrl: string | undefined;
  key: string | undefined;
  model: string | undefined;
  /** Hard cap sent as max_tokens on every call. */
  maxTokens: number;
  reasoningEffort: AiReasoningEffort;
}

export interface RemoteChatRequest {
  endpoint: RemoteChatEndpoint;
  label: Exclude<RemoteLabel, 'EMBEDDING'>;
  messages: RemoteChatMessage[];
  document?: RemotePdfDocument;
  maxNewTokens: number;
  temperature: number;
  jsonSchema?: Record<string, unknown>;
  structuredOutput: AiStructuredOutput;
  timeoutMs: number;
  requestId?: string;
  signal?: AbortSignal;
}

export interface RemoteChatResult {
  text: string;
  tokensGenerated: number | null;
  finishReason: LocalFinishReason;
}

export interface RemoteImageRequest {
  endpoint: RemoteChatEndpoint;
  png: Uint8Array;
  timeoutMs: number;
  requestId?: string;
}

export interface RemoteTranscription {
  text: string;
  uncertain: boolean;
}

export interface RemoteEmbeddingRequest {
  baseUrl: string | undefined;
  key: string | undefined;
  model: string | undefined;
  texts: string[];
  batchSize: number;
  outputDimension: number;
  normalize: boolean;
  timeoutMs: number;
  requestId?: string;
  signal?: AbortSignal;
}
