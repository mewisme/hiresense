import type {
  LocalGenerationResponse,
  LocalLimitsResponse,
  LocalModelIdentity,
  LocalModelProfileResponse,
  LocalTokenCountResponse,
  PdfImageManifest,
  PdfNativeTextResponse,
  PdfOcrResponse,
} from '@hiresense/types';
import { AiClientError } from './ai-client.error';

type Rec = Record<string, unknown>;

function record(value: unknown): value is Rec {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function int(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min;
}
function str(value: unknown): value is string {
  return typeof value === 'string';
}
function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(str);
}

function invalid(what: string): never {
  throw new AiClientError(
    'AI_INVALID_RESPONSE',
    `AI service returned an invalid ${what} response`,
  );
}

export function isLocalModelIdentity(
  value: unknown,
): value is LocalModelIdentity {
  if (!record(value) || !record(value.decoder)) return false;
  return (
    value.provider === 'huggingface' &&
    nonEmpty(value.model) &&
    nonEmpty(value.revision) &&
    nonEmpty(value.device) &&
    nonEmpty(value.dtype) &&
    nonEmpty(value.configHash) &&
    int(value.maxContextLength, 1) &&
    nonEmpty(value.decoder.algorithm) &&
    nonEmpty(value.decoder.dependency) &&
    nonEmpty(value.decoder.version)
  );
}

const FINISH = ['stop', 'length', 'timeout', 'cancelled', 'unknown'];
const STATES = ['DISABLED', 'UNINITIALIZED', 'LOADING', 'READY', 'FAILED'];

export function validateGenerationResponse(
  value: unknown,
): LocalGenerationResponse {
  if (
    !record(value) ||
    !str(value.text) ||
    !(value.tokensGenerated === null || int(value.tokensGenerated, 0)) ||
    !FINISH.includes(value.finishReason as string) ||
    !isLocalModelIdentity(value.identity)
  )
    invalid('generation');
  return value as unknown as LocalGenerationResponse;
}

export function validateTokenCountResponse(
  value: unknown,
): LocalTokenCountResponse {
  if (
    !record(value) ||
    !int(value.tokens, 0) ||
    !isLocalModelIdentity(value.identity)
  )
    invalid('token count');
  return value as unknown as LocalTokenCountResponse;
}

export function validateProfileResponse(
  value: unknown,
): LocalModelProfileResponse {
  if (
    !record(value) ||
    !STATES.includes(value.state as string) ||
    !nonEmpty(value.configuredFingerprint)
  )
    invalid('inference profile');
  const profile = (value as Rec).profile;
  // Only a READY runtime has a profile; never fabricate one for other states.
  if (
    value.state === 'READY' ? !isLocalModelIdentity(profile) : profile !== null
  )
    invalid('inference profile');
  return value as unknown as LocalModelProfileResponse;
}

export function validateLimitsResponse(value: unknown): LocalLimitsResponse {
  if (!record(value) || !record(value.llm) || !record(value.ocr))
    invalid('limits');
  const positive = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (
    !int(value.llm.maxNewTokens, 1) ||
    typeof value.llm.temperature !== 'number' ||
    !(value.llm.temperature >= 0 && value.llm.temperature <= 2) ||
    !positive(value.llm.timeoutMs) ||
    !positive(value.ocr.timeoutMs)
  )
    invalid('limits');
  return value as unknown as LocalLimitsResponse;
}

export function validateNativeTextResponse(
  value: unknown,
): PdfNativeTextResponse {
  if (
    !record(value) ||
    !int(value.pageCount, 0) ||
    !strings(value.warnings) ||
    !strings(value.links) ||
    typeof value.hasImages !== 'boolean' ||
    !Array.isArray(value.pages) ||
    !value.pages.every(
      (page) => record(page) && int(page.page, 1) && str(page.text),
    )
  )
    invalid('PDF text');
  return value as unknown as PdfNativeTextResponse;
}

export function validateImageManifest(value: unknown): PdfImageManifest {
  if (
    !record(value) ||
    !Array.isArray(value.images) ||
    !value.images.every(
      (image) =>
        record(image) &&
        int(image.page, 1) &&
        int(image.imageIndex, 0) &&
        int(image.width, 1) &&
        int(image.height, 1) &&
        typeof image.largest === 'boolean',
    )
  )
    invalid('PDF image manifest');
  return value as unknown as PdfImageManifest;
}

export function validateOcrResponse(value: unknown): PdfOcrResponse {
  if (
    !record(value) ||
    !str(value.text) ||
    !nonEmpty(value.provider) ||
    !strings(value.warnings) ||
    !Array.isArray(value.pages) ||
    !value.pages.every(
      (page) => record(page) && int(page.page, 1) && str(page.text),
    )
  )
    invalid('OCR');
  return value as unknown as PdfOcrResponse;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function assertPng(bytes: Uint8Array): void {
  if (
    bytes.length < PNG_SIGNATURE.length ||
    !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
  )
    invalid('PDF image');
}
