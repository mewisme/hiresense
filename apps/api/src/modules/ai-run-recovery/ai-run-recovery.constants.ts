export const AI_RECOVERY_RUN_TYPES = [
  'RESUME_PARSE',
  'JOB_INTELLIGENCE',
  'APPLICATION_MATCH',
  'CANDIDATE_RECOMMENDATION',
  'RESUME_VERSION_UNPARSED',
  'CV_JOB_ASSESSMENT',
] as const;
export type AiRecoveryRunType = (typeof AI_RECOVERY_RUN_TYPES)[number];

/** Types whose FAILED rows are re-queued in place. */
export const AI_RUN_RETRY_TYPES = [
  'RESUME_PARSE',
  'JOB_INTELLIGENCE',
  'APPLICATION_MATCH',
] as const;
export type AiRunRetryType = (typeof AI_RUN_RETRY_TYPES)[number];

/**
 * Error codes that indicate a transient condition (AI/OCR/LLM outage, load,
 * timeout). Operator/permanent codes (SOURCE_FILE_*, *_NOT_CONFIGURED,
 * AI_INPUT_STALE, AI_INVALID_RESPONSE, MATCHING_INPUT_*, LLM_DISABLED, ...)
 * are intentionally absent. The generic *_FAILED codes are retryable in their
 * services and are bounded here by the attempt cap.
 */
export const TRANSIENT_AI_ERROR_CODES: readonly string[] = [
  'AI_TIMEOUT',
  'AI_UNAVAILABLE',
  'AI_SERVICE_ERROR',
  'OCR_RUNTIME_LOADING',
  'OCR_BUSY',
  'OCR_TIMEOUT',
  'PDF_BUSY',
  'PDF_WORKER_TIMEOUT',
  'PDF_WORKER_FAILED',
  'PDF_UNAVAILABLE',
  'EMBEDDING_BUSY',
  'EMBEDDING_TIMEOUT',
  'LLM_BUSY',
  'LLM_RUNTIME_LOADING',
  'LLM_TIMEOUT',
  'LLM_MODEL_LOAD_FAILED',
  'AI_RUN_STALE',
  'RESUME_PARSING_FAILED',
  'JOB_INTELLIGENCE_FAILED',
  'MATCHING_FAILED',
];

export function isTransientAiErrorCode(
  code: string | null | undefined,
): boolean {
  return code != null && TRANSIENT_AI_ERROR_CODES.includes(code);
}

/** attemptsDone 0 → base, then x5 per attempt, capped at maxMs. */
export function retryDelayMs(
  attemptsDone: number,
  baseMs: number,
  maxMs: number,
): number {
  return Math.min(baseMs * 5 ** Math.max(0, attemptsDone), maxMs);
}

export type AiRecoveryGaveUpReason = 'MAX_ATTEMPTS' | 'STALE_EXHAUSTED';
