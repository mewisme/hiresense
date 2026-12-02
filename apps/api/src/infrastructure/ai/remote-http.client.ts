import { AiClientError } from './ai-client.error';

export type RemoteLabel = 'LLM' | 'OCR' | 'EMBEDDING' | 'SYSTEMONE';

/** Counted JSON response limit for remote providers and local tool JSON. */
export const MAX_REMOTE_JSON_BYTES = 8 * 1024 * 1024;
/** Counted limit for the lossless PNG returned by the local PDF image tool. */
export const MAX_PNG_BYTES = 32 * 1024 * 1024;
const MAX_ERROR_BODY_BYTES = 64 * 1024;

function configInvalid(label: RemoteLabel, message: string): AiClientError {
  return new AiClientError(`${label}_CONFIG_INVALID`, message);
}

function parseBaseUrl(
  baseUrl: string | undefined,
  label: RemoteLabel,
): { raw: string; url: URL } {
  const raw = (baseUrl ?? '').trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw configInvalid(label, `${label} API base URL must be an http(s) URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw configInvalid(label, `${label} API base URL must be an http(s) URL`);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    raw.endsWith('?')
  )
    throw configInvalid(
      label,
      `${label} API base URL must not embed credentials, a query or a fragment`,
    );
  return { raw: raw.replace(/\/+$/, ''), url };
}

/** OpenAI-compatible: POST {baseUrl}{path}; the operator's base includes /v1. */
export function openAiEndpoint(
  baseUrl: string | undefined,
  path: '/chat/completions' | '/embeddings',
  label: RemoteLabel,
): string {
  return parseBaseUrl(baseUrl, label).raw + path;
}

/**
 * Anthropic Messages: POST {root}/v1/messages. The base may be the API root,
 * `/v1` or the full `/v1/messages`; the path is normalised exactly once.
 */
export function anthropicEndpoint(
  baseUrl: string | undefined,
  label: RemoteLabel,
): string {
  const { raw } = parseBaseUrl(baseUrl, label);
  if (raw.endsWith('/messages')) return raw;
  if (raw.endsWith('/v1')) return `${raw}/messages`;
  return `${raw}/v1/messages`;
}

export function mapRemoteStatus(
  status: number,
  label: RemoteLabel,
): AiClientError {
  // Vendor bodies can echo private resume text: only the status survives.
  const message = `Remote ${label} API returned HTTP ${status}`;
  if (status === 408 || status === 429 || status >= 500)
    return new AiClientError('AI_UNAVAILABLE', message, status);
  if (status === 401 || status === 403 || status === 404)
    return new AiClientError(`${label}_CONFIG_INVALID`, message, status);
  return new AiClientError('AI_REQUEST_REJECTED', message, status);
}

export interface BoundedRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs: number;
  maxBytes: number;
  /** Read (bounded) the body of non-2xx responses instead of discarding it. */
  readErrorBody?: boolean;
  /** Caller cancellation (e.g. the owning run lost its claim). */
  signal?: AbortSignal;
}

export interface BoundedResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  bytes: Uint8Array;
}

async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export function abortedError(): AiClientError {
  return new AiClientError('AI_ABORTED', 'AI request was aborted');
}

function tooLarge(): AiClientError {
  return new AiClientError(
    'AI_INVALID_RESPONSE',
    'AI response exceeds the allowed size',
  );
}

/**
 * One HTTP exchange with a hard deadline covering connect, headers and body,
 * no redirects (credentials are never replayed) and a byte-counted body read.
 * Error messages never carry the URL, request or vendor body.
 */
export async function fetchBounded(
  request: BoundedRequest,
): Promise<BoundedResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
    },
    Math.max(1, Math.floor(request.timeoutMs)),
  );
  try {
    const response = await fetch(request.url, {
      method: request.method ?? 'POST',
      headers: request.headers,
      body: request.body,
      redirect: 'error',
      signal: request.signal
        ? AbortSignal.any([controller.signal, request.signal])
        : controller.signal,
    });
    const ok = response.status >= 200 && response.status < 300;
    let bytes: Uint8Array = new Uint8Array(0);
    if (ok) bytes = await readBounded(response, request.maxBytes);
    else if (request.readErrorBody)
      bytes = await readBounded(response, MAX_ERROR_BODY_BYTES).catch(
        () => new Uint8Array(0),
      );
    else await response.body?.cancel().catch(() => undefined);
    return { status: response.status, ok, headers: response.headers, bytes };
  } catch (error) {
    if (error instanceof AiClientError) throw error;
    if (request.signal?.aborted && !timedOut) throw abortedError();
    if (timedOut || (error instanceof Error && error.name === 'TimeoutError'))
      throw new AiClientError('AI_TIMEOUT', 'AI request timed out');
    throw new AiClientError('AI_UNAVAILABLE', 'AI endpoint is unavailable');
  } finally {
    clearTimeout(timer);
  }
}

export function decodeJsonObject(bytes: Uint8Array): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    ) as unknown;
  } catch {
    throw new AiClientError(
      'AI_INVALID_RESPONSE',
      'AI response is not valid JSON',
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AiClientError(
      'AI_INVALID_RESPONSE',
      'AI response has an unexpected shape',
    );
  return value as Record<string, unknown>;
}

export interface RemoteJsonRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  label: RemoteLabel;
  requestId?: string;
  maxBytes?: number;
  signal?: AbortSignal;
}

/** POST JSON to a remote provider and return the validated JSON object. */
export async function postRemoteJson(
  request: RemoteJsonRequest,
): Promise<Record<string, unknown>> {
  const response = await fetchBounded({
    url: request.url,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(request.requestId ? { 'x-request-id': request.requestId } : {}),
      ...request.headers,
    },
    body: JSON.stringify(request.body),
    timeoutMs: request.timeoutMs,
    maxBytes: request.maxBytes ?? MAX_REMOTE_JSON_BYTES,
    signal: request.signal,
  });
  if (response.status !== 200)
    throw mapRemoteStatus(response.status, request.label);
  return decodeJsonObject(response.bytes);
}
