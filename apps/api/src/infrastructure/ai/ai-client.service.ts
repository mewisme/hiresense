import { createHash, randomUUID } from 'node:crypto';
import type {
  AiRequestMetadata,
  EmbeddingProfileIdentity,
  EmbeddingRequest,
  EmbeddingResponse,
  LocalGenerationRequest,
  LocalGenerationResponse,
  LocalLimitsResponse,
  LocalModelProfileResponse,
  LocalTokenCountRequest,
  LocalTokenCountResponse,
  PdfImageManifest,
  PdfOcrResponse,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRequestId } from '../../common/request-context';
import { AiClientError } from './ai-client.error';
import type { AiCapability } from './inference.types';
import {
  assertPng,
  validateGenerationResponse,
  validateImageManifest,
  validateNativeTextResponse,
  validateOcrResponse,
  validateLimitsResponse,
  validateProfileResponse,
  validateTokenCountResponse,
} from './local-inference.validation';
import {
  abortedError,
  fetchBounded,
  MAX_PNG_BYTES,
} from './remote-http.client';
import type { ExtractResumeTextInput } from './dto/extract-resume-text.dto';
import { buildNativePdfText, type PdfNativeText } from './pdf-text-merge.util';

const RESUME_EXTRACTION_TIMEOUT_MS = 360_000;
/** Slack over the model deadline so Python reports its own timeout first. */
const LOCAL_TRANSPORT_MARGIN_MS = 5_000;
/** Limits are service configuration: re-read rarely, never per request. */
const LIMITS_TTL_MS = 60_000;

@Injectable()
export class AiClientService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly serviceApiKey?: string;
  private limits?: { value: LocalLimitsResponse; expiresAt: number };

  constructor(configService: ConfigService) {
    this.baseUrl = configService
      .getOrThrow<string>('ai.baseUrl')
      .replace(/\/+$/, '');
    this.timeoutMs = configService.getOrThrow<number>('ai.timeoutMs');
    this.serviceApiKey =
      typeof configService.get === 'function'
        ? configService.get<string>('ai.serviceApiKey')
        : undefined;
  }

  async checkReady(metadata?: AiRequestMetadata): Promise<void> {
    const payload = await this.request('/ready', { method: 'GET' }, metadata);
    if (
      !payload ||
      typeof payload !== 'object' ||
      (payload as Record<string, unknown>).status !== 'ready'
    )
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid readiness response',
      );
  }

  /** Local inference/PDF readiness; `capabilities` are local runtime names only. */
  async checkLocalReady(
    capabilities: AiCapability[],
    metadata?: AiRequestMetadata,
  ): Promise<void> {
    const query = capabilities.length
      ? `?capabilities=${encodeURIComponent(capabilities.join(','))}`
      : '';
    const payload = await this.request(
      `/ready${query}`,
      { method: 'GET' },
      metadata,
    );
    if (
      !payload ||
      typeof payload !== 'object' ||
      (payload as Record<string, unknown>).status !== 'ready'
    )
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid readiness response',
      );
  }

  async generateLocal(
    input: LocalGenerationRequest,
    metadata?: AiRequestMetadata,
  ): Promise<LocalGenerationResponse> {
    const payload = await this.postJson(
      '/v2/inference/generate',
      input,
      metadata,
      input.timeoutMs + LOCAL_TRANSPORT_MARGIN_MS,
    );
    return validateGenerationResponse(payload);
  }

  async countLocalTokens(
    input: LocalTokenCountRequest,
    metadata?: AiRequestMetadata,
  ): Promise<LocalTokenCountResponse> {
    const payload = await this.postJson(
      '/v2/inference/token-count',
      input,
      metadata,
    );
    return validateTokenCountResponse(payload);
  }

  /** Local-model budgets owned by the AI service (cached; the service is the only source). */
  async getLocalLimits(
    metadata?: AiRequestMetadata,
  ): Promise<LocalLimitsResponse> {
    if (this.limits && this.limits.expiresAt > Date.now())
      return this.limits.value;
    const payload = await this.request(
      '/v2/limits',
      { method: 'GET' },
      metadata,
    );
    const value = validateLimitsResponse(payload);
    this.limits = { value, expiresAt: Date.now() + LIMITS_TTL_MS };
    return value;
  }

  async getLocalLlmProfile(
    metadata?: AiRequestMetadata,
    initialize = false,
    timeoutMs?: number,
  ): Promise<LocalModelProfileResponse> {
    const payload = await this.request(
      `/v2/inference/profile?initialize=${initialize ? 'true' : 'false'}`,
      { method: 'GET' },
      metadata,
      timeoutMs ?? (initialize ? RESUME_EXTRACTION_TIMEOUT_MS : undefined),
    );
    return validateProfileResponse(payload);
  }

  async extractPdfNativeText(
    input: ExtractResumeTextInput,
    metadata?: AiRequestMetadata,
  ): Promise<PdfNativeText> {
    const payload = await this.request(
      '/v2/tools/pdf/extract-native',
      { method: 'POST', body: this.pdfForm(input) },
      metadata,
    );
    return buildNativePdfText(validateNativeTextResponse(payload));
  }

  async getPdfImageManifest(
    input: ExtractResumeTextInput,
    metadata?: AiRequestMetadata,
  ): Promise<PdfImageManifest> {
    const payload = await this.request(
      '/v2/tools/pdf/image-manifest',
      { method: 'POST', body: this.pdfForm(input) },
      metadata,
    );
    return validateImageManifest(payload);
  }

  /** One lossless RGB PNG; the PDF is re-uploaded per image (no server state). */
  async getPdfImage(
    input: ExtractResumeTextInput & { page: number; imageIndex: number },
    metadata?: AiRequestMetadata,
    timeoutMs?: number,
  ): Promise<Uint8Array> {
    const form = this.pdfForm(input);
    form.append('page', String(input.page));
    form.append('imageIndex', String(input.imageIndex));
    const bytes = await this.requestBinary(
      '/v2/tools/pdf/image',
      { method: 'POST', body: form },
      metadata,
      timeoutMs,
    );
    assertPng(bytes);
    return bytes;
  }

  async ocrPdfLocal(
    input: ExtractResumeTextInput & {
      imageSelection: 'all' | 'largest';
      /** Absolute 1-based pages to OCR; omitted means every page. */
      pageNumbers?: number[];
    },
    metadata?: AiRequestMetadata,
    timeoutMs?: number,
  ): Promise<PdfOcrResponse> {
    const form = this.pdfForm(input);
    form.append('imageSelection', input.imageSelection);
    if (input.pageNumbers)
      form.append('pageNumbers', JSON.stringify(input.pageNumbers));
    const payload = await this.request(
      '/v2/tools/ocr/pdf',
      { method: 'POST', body: form },
      metadata,
      timeoutMs,
    );
    return validateOcrResponse(payload);
  }

  private pdfForm(input: ExtractResumeTextInput): FormData {
    const form = new FormData();
    form.append(
      'file',
      new Blob([Uint8Array.from(input.file)], { type: input.contentType }),
      input.filename,
    );
    return form;
  }

  private async requestBinary(
    path: string,
    init: RequestInit,
    metadata?: AiRequestMetadata,
    timeoutMs = this.timeoutMs,
  ): Promise<Uint8Array> {
    const headers: Record<string, string> = {
      'x-request-id': metadata?.requestId ?? getRequestId() ?? randomUUID(),
    };
    if (this.serviceApiKey)
      headers.authorization = `Bearer ${this.serviceApiKey}`;
    const response = await fetchBounded({
      url: `${this.baseUrl}${path}`,
      method: init.method === 'GET' ? 'GET' : 'POST',
      headers,
      body: init.body as BodyInit | undefined,
      timeoutMs,
      maxBytes: MAX_PNG_BYTES,
      readErrorBody: true,
      signal: metadata?.signal,
    });
    if (!response.ok) {
      let payload: unknown = null;
      try {
        payload = JSON.parse(new TextDecoder().decode(response.bytes));
      } catch {
        payload = null;
      }
      const detail = this.readErrorDetail(payload);
      throw new AiClientError(detail.code, detail.message, response.status);
    }
    if (!(response.headers.get('content-type') ?? '').startsWith('image/png'))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid PDF image response',
      );
    return response.bytes;
  }

  async embed(
    input: EmbeddingRequest,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingResponse> {
    const payload = await this.postJson('/v2/embeddings', input, metadata);
    if (!this.isEmbeddingResponse(payload, input))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid embedding response',
      );
    return payload;
  }

  async getEmbeddingProfile(
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingProfileIdentity> {
    const payload = await this.request(
      '/v2/embeddings/profile',
      { method: 'GET' },
      metadata,
    );
    if (!this.isEmbeddingProfileIdentity(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid embedding profile response',
      );
    return payload as EmbeddingProfileIdentity;
  }

  async prepareEmbeddingProfile(
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingProfileIdentity> {
    const payload = await this.request(
      '/v2/embeddings/profile?initialize=true',
      { method: 'GET' },
      metadata,
    );
    if (!this.isEmbeddingProfileIdentity(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid embedding profile response',
      );
    return payload as EmbeddingProfileIdentity;
  }

  private readErrorDetail(payload: unknown): { code: string; message: string } {
    if (!payload || typeof payload !== 'object')
      return { code: 'AI_SERVICE_ERROR', message: 'AI service request failed' };
    const detail = (payload as Record<string, unknown>).detail;
    if (!detail || typeof detail !== 'object')
      return { code: 'AI_SERVICE_ERROR', message: 'AI service request failed' };
    const record = detail as Record<string, unknown>;
    return {
      code: typeof record.code === 'string' ? record.code : 'AI_SERVICE_ERROR',
      message:
        typeof record.message === 'string'
          ? record.message
          : 'AI service request failed',
    };
  }

  private async postJson(
    path: string,
    body: unknown,
    metadata?: AiRequestMetadata,
    timeoutMs?: number,
  ): Promise<unknown> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      metadata,
      timeoutMs,
    );
  }

  private async request(
    path: string,
    init: RequestInit,
    metadata?: AiRequestMetadata,
    timeoutMs = this.timeoutMs,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const headers = new Headers(init.headers);
    if (!headers.has('x-request-id'))
      headers.set(
        'x-request-id',
        metadata?.requestId ?? getRequestId() ?? randomUUID(),
      );
    if (this.serviceApiKey && !headers.has('authorization')) {
      headers.set('authorization', `Bearer ${this.serviceApiKey}`);
    }

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: metadata?.signal
          ? AbortSignal.any([controller.signal, metadata.signal])
          : controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const detail = this.readErrorDetail(payload);
        throw new AiClientError(detail.code, detail.message, response.status);
      }

      return payload;
    } catch (error) {
      if (error instanceof AiClientError) throw error;
      if (metadata?.signal?.aborted) throw abortedError();
      if (error instanceof Error && error.name === 'AbortError')
        throw new AiClientError(
          'AI_TIMEOUT',
          `AI service request timed out after ${timeoutMs}ms`,
        );
      throw new AiClientError(
        'AI_UNAVAILABLE',
        error instanceof Error ? error.message : 'AI service is unavailable',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private isEmbeddingResponse(
    value: unknown,
    request: EmbeddingRequest,
  ): value is EmbeddingResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    const profile = result.profile;
    const expectedTask = request.task ?? 'generic';
    if (
      result.task !== expectedTask ||
      !profile ||
      typeof profile !== 'object' ||
      !Array.isArray(result.embeddings) ||
      result.embeddings.length !== request.texts.length
    )
      return false;

    if (!this.isEmbeddingProfileIdentity(profile)) return false;
    const identity = profile as Record<string, unknown>;

    return result.embeddings.every((item, index) => {
      if (!item || typeof item !== 'object') return false;
      const embedding = item as Record<string, unknown>;
      const text = request.texts[index];
      if (text === undefined) return false;
      return (
        this.isSha256(embedding.inputHash) &&
        embedding.inputHash === this.sha256(text) &&
        Array.isArray(embedding.vector) &&
        embedding.vector.length === identity.outputDimension &&
        embedding.vector.every(
          (component) =>
            typeof component === 'number' && Number.isFinite(component),
        )
      );
    });
  }

  private isEmbeddingProfileIdentity(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const identity = value as Record<string, unknown>;
    return (
      typeof identity.provider === 'string' &&
      typeof identity.model === 'string' &&
      typeof identity.revision === 'string' &&
      typeof identity.device === 'string' &&
      typeof identity.dtype === 'string' &&
      this.isPositiveInteger(identity.outputDimension) &&
      this.isPositiveInteger(identity.maxLength) &&
      typeof identity.normalized === 'boolean' &&
      this.isSha256(identity.configHash)
    );
  }

  private isConfidence(value: unknown): value is number {
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 1
    );
  }

  private isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
  }

  private isPositiveInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0;
  }

  private isSha256(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  private isNullableNonNegativeInteger(value: unknown): value is number | null {
    return value === null || this.isNonNegativeInteger(value);
  }
}
