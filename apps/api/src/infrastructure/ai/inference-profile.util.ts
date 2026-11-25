import { createHash } from 'node:crypto';
import type { EmbeddingProfileIdentity } from '@hiresense/types';
import type {
  AiEmbeddingConfig,
  AiLlmConfig,
  AiOcrConfig,
  AiRemoteProtocol,
} from '../../config/ai.config';
import { AiClientError } from './ai-client.error';
import type {
  OcrExecutionIdentity,
  RemoteModelIdentity,
} from './inference.types';
import { anthropicEndpoint, openAiEndpoint } from './remote-http.client';

export const OPENAI_DECODER_ALGORITHM =
  'openai-chat-completions-response-format-v1';
export const ANTHROPIC_DECODER_ALGORITHM =
  'anthropic-messages-structured-output-v1';
export const REMOTE_EMBEDDING_CONFIG_VERSION = 'backend-embedding-v1';
/** Remote tokenizers are unknown; UTF-8 bytes / 3 is a deliberately cautious estimate. */
export const REMOTE_BYTES_PER_TOKEN = 3;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort())
      result[key] = canonicalize((value as Record<string, unknown>)[key]);
    return result;
  }
  if (typeof value === 'number' && !Number.isFinite(value))
    throw new Error('Non-finite number cannot be hashed');
  return value;
}

/** Sorted keys, no whitespace, non-ASCII kept; matches the Python canonical hash. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function canonicalHash(value: unknown): string {
  return createHash('sha256')
    .update(canonicalJson(value), 'utf8')
    .digest('hex');
}

export function remoteEndpointUrl(
  protocol: AiRemoteProtocol,
  baseUrl: string | undefined,
  label: 'LLM' | 'OCR' | 'EMBEDDING',
): string {
  return protocol === 'anthropic'
    ? anthropicEndpoint(baseUrl, label)
    : openAiEndpoint(baseUrl, '/chat/completions', label);
}

export function isRemoteLlmConfigured(llm: AiLlmConfig): boolean {
  return Boolean(llm.remote.baseUrl && llm.remote.model);
}

export function isRemoteOcrConfigured(ocr: AiOcrConfig): boolean {
  return Boolean(ocr.remote.baseUrl && ocr.remote.model);
}

/** Embeddings have no Anthropic endpoint: only an openai-compatible remote counts. */
export function isRemoteEmbeddingConfigured(
  embedding: AiEmbeddingConfig,
): boolean {
  return Boolean(
    embedding.remote.baseUrl &&
    embedding.remote.model &&
    embedding.remote.protocol === 'openai-compatible',
  );
}

/** Non-secret fingerprint of the configured LLM backend (sizes, effort, endpoint). */
export function configuredLlmFingerprint(
  llm: AiLlmConfig,
  anthropicVersion: string,
): string {
  return canonicalHash({
    provider: llm.provider,
    localFallback: llm.localFallback,
    remote: {
      protocol: llm.remote.protocol,
      model: llm.remote.model ?? null,
      revision: llm.remote.revision ?? null,
      maxContextLength: llm.remote.maxContextLength,
      structuredOutput: llm.remote.structuredOutput,
      maxTokens: llm.remote.maxTokens,
      reasoningEffort: llm.remote.reasoningEffort,
      temperature: llm.remote.temperature,
      endpointConfigured: Boolean(llm.remote.baseUrl),
    },
    anthropicVersion:
      llm.remote.protocol === 'anthropic' ? anthropicVersion : null,
  });
}

/** Identity of the remote LLM that really serves a request (no secrets). */
export function buildRemoteLlmIdentity(
  llm: AiLlmConfig,
  anthropicVersion: string,
): RemoteModelIdentity {
  const protocol = llm.remote.protocol;
  const model = llm.remote.model?.trim();
  if (!model)
    throw new AiClientError(
      'LLM_CONFIG_INVALID',
      'Remote LLM API model is not configured',
    );
  const endpoint = remoteEndpointUrl(protocol, llm.remote.baseUrl, 'LLM');
  const algorithm =
    protocol === 'anthropic'
      ? ANTHROPIC_DECODER_ALGORITHM
      : OPENAI_DECODER_ALGORITHM;
  return {
    provider: protocol,
    model,
    revision:
      llm.remote.revision ??
      canonicalHash({ provider: protocol, model, endpoint }),
    device: 'remote',
    dtype: 'api',
    configHash: canonicalHash({
      configured: configuredLlmFingerprint(llm, anthropicVersion),
      decoder: {
        algorithm,
        structuredOutput: llm.remote.structuredOutput,
        ...(protocol === 'anthropic' ? { apiVersion: anthropicVersion } : {}),
      },
    }),
    maxContextLength: llm.remote.maxContextLength,
    decoder: {
      algorithm,
      dependency: 'remote-api',
      version:
        protocol === 'anthropic'
          ? anthropicVersion
          : llm.remote.structuredOutput,
    },
  };
}

// BAAI/bge-m3 is the only logical model with built-in defaults; any other
// model must declare its own dimension/length (as the Python profiles did).
const EMBEDDING_DEFAULTS: Record<
  string,
  { dimension: number; maxLength: number }
> = { 'baai/bge-m3': { dimension: 1024, maxLength: 8192 } };
const TASK_PROMPT_MODELS: Record<string, true> = {
  'jinaai/jina-embeddings-v3': true,
};

export function buildRemoteEmbeddingIdentity(
  embedding: AiEmbeddingConfig,
): EmbeddingProfileIdentity {
  const model = embedding.remote.model?.trim();
  if (!model || embedding.remote.protocol !== 'openai-compatible')
    throw new AiClientError(
      'EMBEDDING_CONFIG_INVALID',
      'Remote embedding API requires an openai-compatible endpoint and model',
    );
  const logical = model.toLowerCase();
  if (TASK_PROMPT_MODELS[logical])
    throw new AiClientError(
      'EMBEDDING_CONFIG_INVALID',
      'The logical embedding model needs task prompts, which the remote API cannot apply',
    );
  const defaults = EMBEDDING_DEFAULTS[logical];
  const outputDimension = embedding.outputDimension ?? defaults?.dimension;
  const maxLength = embedding.maxLength ?? defaults?.maxLength;
  if (!outputDimension || !maxLength)
    throw new AiClientError(
      'EMBEDDING_CONFIG_INVALID',
      'Custom embedding models require an explicit output dimension and maximum length',
    );
  const endpoint = openAiEndpoint(
    embedding.remote.baseUrl,
    '/embeddings',
    'EMBEDDING',
  );
  const revision =
    embedding.remote.revision ??
    canonicalHash({ provider: 'openai-compatible', model, endpoint });
  return {
    provider: 'openai-compatible',
    model,
    revision,
    device: 'remote',
    dtype: 'api',
    outputDimension,
    maxLength,
    normalized: embedding.normalize,
    configHash: canonicalHash({
      version: REMOTE_EMBEDDING_CONFIG_VERSION,
      provider: 'openai-compatible',
      model,
      revision,
      outputDimension,
      maxLength,
      normalized: embedding.normalize,
      taskPolicy: 'no-task-prompts',
    }),
  };
}

export function buildRemoteOcrIdentity(
  ocr: AiOcrConfig,
  protocol: AiRemoteProtocol,
  anthropicVersion: string,
): OcrExecutionIdentity {
  const model = ocr.remote.model?.trim() ?? null;
  return {
    provider: protocol,
    model,
    revision: null,
    configHash: canonicalHash({
      provider: protocol,
      model,
      endpoint: remoteEndpointUrl(protocol, ocr.remote.baseUrl, 'OCR'),
      maxTokens: ocr.remote.maxTokens,
      reasoningEffort: ocr.remote.reasoningEffort,
      anthropicVersion: protocol === 'anthropic' ? anthropicVersion : null,
    }),
  };
}

export function buildLocalOcrIdentity(provider: string): OcrExecutionIdentity {
  return {
    provider,
    model: null,
    revision: null,
    configHash: canonicalHash({ provider, scope: 'local-ocr' }),
  };
}

export function utf8Length(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/** Remote token estimate: ceil(UTF-8 bytes / 3). */
export function estimateRemoteTokens(utf8Bytes: number): number {
  return Math.ceil(utf8Bytes / REMOTE_BYTES_PER_TOKEN);
}
