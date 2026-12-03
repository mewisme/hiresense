import { tuning } from './tuning';

export type AiRemoteProtocol = 'openai-compatible' | 'anthropic';
export type AiBackendProvider = 'auto' | 'local' | AiRemoteProtocol;
export type AiReasoningEffort =
  'auto' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AiStructuredOutput = 'json_schema' | 'json_object' | 'off';

export interface AiRemoteEndpointConfig {
  baseUrl: string | undefined;
  key: string | undefined;
  protocol: AiRemoteProtocol;
  model: string | undefined;
  timeoutMs: number;
  cooldownMs: number;
}

export interface AiLlmConfig {
  enabled: boolean;
  provider: AiBackendProvider;
  localFallback: boolean;
  remote: AiRemoteEndpointConfig & {
    revision: string | undefined;
    maxContextLength: number;
    structuredOutput: AiStructuredOutput;
    maxTokens: number;
    reasoningEffort: AiReasoningEffort;
    budgetRatio: number;
    /** Concurrent remote LLM calls per process (resume parts fan out). */
    concurrency: number;
    temperature: number;
  };
  profileMaxNewTokens: number;
  profileTimeoutMs: number;
  recommendationMaxNewTokens: number;
  recommendationTimeoutMs: number;
}

export interface AiOcrConfig {
  enabled: boolean;
  provider: AiBackendProvider;
  localFallback: boolean;
  remote: AiRemoteEndpointConfig & {
    maxTokens: number;
    reasoningEffort: AiReasoningEffort;
    budgetRatio: number;
  };
  httpOcrUrl: string | undefined;
}

export interface AiEmbeddingConfig {
  enabled: boolean;
  provider: 'auto' | 'local' | 'openai-compatible' | 'anthropic';
  localFallback: boolean;
  remote: AiRemoteEndpointConfig & { revision: string | undefined };
  batchSize: number;
  maxLength: number | undefined;
  outputDimension: number | undefined;
  normalize: boolean;
}

/** TypeSafe System One (Jev) verifier: decisions over source text, never text generation. */
export interface AiSystemOneConfig {
  enabled: boolean;
  baseUrl: string | undefined;
  key: string | undefined;
  /** Versioned model id (e.g. jev-1.14.0); part of the recommendation assessment identity. */
  model: string | undefined;
  timeoutMs: number;
  concurrency: number;
  /** Downgrade a requirement judgment when Jev answers NOT_EVIDENCED at this confidence or above. */
  requirementUnsupportedConfidence: number;
  /** Drop a resume skill when P(excerpt claims the skill) is below this value. */
  skillRejectProbability: number;
}

const EFFORTS: AiReasoningEffort[] = [
  'auto',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

type Env = NodeJS.ProcessEnv;

/** Heartbeats run every min(30s, stale/3); a shorter window would reclaim live runs. */
const MIN_STALE_RUN_AFTER_MS = 30_000;

function text(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = text(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new Error(`${name} must be a boolean`);
}

function num(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
  integer = false,
): number {
  const raw = text(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    throw new Error(
      `${name} must be ${integer ? 'an integer' : 'a number'} in [${min}, ${max}]`,
    );
  }
  return value;
}

function optionalNum(
  env: Env,
  name: string,
  min: number,
  max: number,
): number | undefined {
  return text(env, name) === undefined
    ? undefined
    : num(env, name, 0, min, max, true);
}

function oneOf<T extends string>(
  env: Env,
  name: string,
  allowed: readonly T[],
  fallback: T,
  legacy: Record<string, T> = {},
): T {
  const raw = text(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (Object.hasOwn(legacy, raw)) return legacy[raw]!;
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  throw new Error(`${name} must be one of: ${allowed.join(', ')}`);
}

function validatedUrl(
  name: string,
  value: string | undefined,
): string | undefined {
  if (value === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute http(s) URL`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `${name} must be an http(s) URL without credentials, query or fragment`,
    );
  }
  return value.replace(/\/+$/, '');
}

function buildEndpoint(
  env: Env,
  prefix: 'LLM' | 'OCR' | 'EMBEDDING',
  sharedBase: string | undefined,
  sharedKey: string | undefined,
  sharedProtocol: AiRemoteProtocol,
  sharedCooldownMs: number,
  defaultTimeoutSeconds: number,
  localModel: string | undefined,
  explicitRemote: boolean,
): AiRemoteEndpointConfig {
  const p = `BACKEND_AI_${prefix}_API_`;
  const baseUrl = validatedUrl(
    `${p}BASE_URL`,
    text(env, `${p}BASE_URL`) ?? sharedBase,
  );
  return {
    baseUrl,
    key: text(env, `${p}KEY`) ?? sharedKey,
    protocol: oneOf(
      env,
      `${p}PROVIDER`,
      ['openai-compatible', 'anthropic'] as const,
      sharedProtocol,
    ),
    model: text(env, `${p}MODEL`) ?? (explicitRemote ? localModel : undefined),
    timeoutMs:
      num(env, `${p}TIMEOUT_SECONDS`, defaultTimeoutSeconds, 1, 300) * 1000,
    cooldownMs:
      num(env, `${p}COOLDOWN_SECONDS`, sharedCooldownMs / 1000, 0, 3600) * 1000,
  };
}

function assertExplicitRemote(
  name: string,
  provider: string,
  remote: AiRemoteEndpointConfig,
  enabled: boolean,
) {
  if (!enabled || provider === 'auto' || provider === 'local') return;
  if (!remote.baseUrl || !remote.model) {
    throw new Error(
      `${name} provider ${provider} requires API base URL and model`,
    );
  }
}

export const aiConfig = () => {
  const env = process.env;
  const isProduction = env.NODE_ENV === 'production';
  const rawKey = env.AI_SERVICE_API_KEY?.trim();

  if (isProduction && !rawKey) {
    throw new Error('AI_SERVICE_API_KEY is required in production');
  }

  if (rawKey && Buffer.byteLength(rawKey, 'utf8') < 32) {
    throw new Error('AI_SERVICE_API_KEY must be at least 32 UTF-8 bytes');
  }

  const sharedBase = validatedUrl(
    'BACKEND_AI_API_BASE_URL',
    text(env, 'BACKEND_AI_API_BASE_URL'),
  );
  const sharedKey = text(env, 'BACKEND_AI_API_KEY');
  const sharedProtocol = oneOf(
    env,
    'BACKEND_AI_API_PROVIDER',
    ['openai-compatible', 'anthropic'] as const,
    'openai-compatible',
  );
  const anthropicVersion =
    text(env, 'BACKEND_AI_API_ANTHROPIC_VERSION') ?? '2026-10-21';
  const sharedCooldownMs =
    num(env, 'BACKEND_AI_API_COOLDOWN_SECONDS', 30, 0, 3600) * 1000;

  const providerOptions = [
    'auto',
    'local',
    'openai-compatible',
    'anthropic',
  ] as const;

  const llmProvider = oneOf(
    env,
    'BACKEND_AI_LLM_PROVIDER',
    providerOptions,
    'auto',
    {
      huggingface: 'local',
    },
  );
  const llmEnabled = bool(env, 'BACKEND_AI_LLM_ENABLED', false);
  const llmRemoteBase = buildEndpoint(
    env,
    'LLM',
    sharedBase,
    sharedKey,
    llmProvider === 'anthropic' ? 'anthropic' : sharedProtocol,
    sharedCooldownMs,
    300,
    undefined,
    false,
  );
  const llm: AiLlmConfig = {
    enabled: llmEnabled,
    provider: llmProvider,
    localFallback: bool(env, 'BACKEND_AI_LLM_LOCAL_FALLBACK', true),
    remote: {
      ...llmRemoteBase,
      protocol:
        llmProvider === 'anthropic' ? 'anthropic' : llmRemoteBase.protocol,
      revision: text(env, 'BACKEND_AI_LLM_API_REVISION'),
      maxContextLength: num(
        env,
        'BACKEND_AI_LLM_API_MAX_CONTEXT_LENGTH',
        1_100_000,
        1024,
        2_000_000,
        true,
      ),
      structuredOutput: oneOf(
        env,
        'BACKEND_AI_LLM_API_STRUCTURED_OUTPUT',
        ['json_schema', 'json_object', 'off'] as const,
        'json_schema',
      ),
      maxTokens: num(
        env,
        'BACKEND_AI_LLM_API_MAX_TOKENS',
        4096,
        64,
        32768,
        true,
      ),
      reasoningEffort: oneOf(
        env,
        'BACKEND_AI_LLM_API_REASONING_EFFORT',
        EFFORTS,
        'max',
      ),
      budgetRatio: num(env, 'BACKEND_AI_LLM_API_BUDGET_RATIO', 0.5, 0.1, 1),
      concurrency: num(
        env,
        'BACKEND_AI_LLM_API_CONCURRENCY',
        tuning.remoteLlmConcurrency,
        1,
        32,
        true,
      ),
      temperature: num(env, 'BACKEND_AI_LLM_API_TEMPERATURE', 0.1, 0, 2),
    },
    profileMaxNewTokens: num(
      env,
      'BACKEND_AI_LLM_PROFILE_MAX_NEW_TOKENS',
      1536,
      64,
      8192,
      true,
    ),
    profileTimeoutMs:
      num(env, 'BACKEND_AI_LLM_PROFILE_TIMEOUT_SECONDS', 40, 1, 300) * 1000,
    recommendationMaxNewTokens: num(
      env,
      'BACKEND_AI_LLM_RECOMMENDATION_MAX_NEW_TOKENS',
      3072,
      64,
      8192,
      true,
    ),
    recommendationTimeoutMs:
      num(env, 'BACKEND_AI_LLM_RECOMMENDATION_TIMEOUT_SECONDS', 120, 1, 300) *
      1000,
  };
  assertExplicitRemote('LLM', llm.provider, llm.remote, llm.enabled);

  const ocrProvider = oneOf(
    env,
    'BACKEND_AI_OCR_PROVIDER',
    providerOptions,
    'auto',
    {
      vision_vlm: 'local',
      lightweight: 'local',
    },
  );
  const ocrRemoteBase = buildEndpoint(
    env,
    'OCR',
    sharedBase,
    sharedKey,
    ocrProvider === 'anthropic' ? 'anthropic' : sharedProtocol,
    sharedCooldownMs,
    300,
    undefined,
    false,
  );
  const ocr: AiOcrConfig = {
    enabled: bool(env, 'BACKEND_AI_OCR_ENABLED', false),
    provider: ocrProvider,
    localFallback: bool(env, 'BACKEND_AI_OCR_LOCAL_FALLBACK', true),
    remote: {
      ...ocrRemoteBase,
      protocol:
        ocrProvider === 'anthropic' ? 'anthropic' : ocrRemoteBase.protocol,
      maxTokens: num(
        env,
        'BACKEND_AI_OCR_API_MAX_TOKENS',
        4096,
        64,
        32768,
        true,
      ),
      reasoningEffort: oneOf(
        env,
        'BACKEND_AI_OCR_API_REASONING_EFFORT',
        EFFORTS,
        'max',
      ),
      budgetRatio: num(env, 'BACKEND_AI_OCR_API_BUDGET_RATIO', 0.6, 0.1, 1),
    },
    httpOcrUrl: validatedUrl(
      'BACKEND_AI_OCR_HTTP_OCR_URL',
      text(env, 'BACKEND_AI_OCR_HTTP_OCR_URL'),
    ),
  };
  assertExplicitRemote('OCR', ocr.provider, ocr.remote, ocr.enabled);

  const embeddingProvider = oneOf(
    env,
    'BACKEND_AI_EMBEDDING_PROVIDER',
    providerOptions,
    'auto',
    { 'sentence-transformers': 'local' },
  );
  const embeddingRemoteBase = buildEndpoint(
    env,
    'EMBEDDING',
    sharedBase,
    sharedKey,
    sharedProtocol,
    sharedCooldownMs,
    30,
    undefined,
    false,
  );
  const embedding: AiEmbeddingConfig = {
    enabled: bool(env, 'BACKEND_AI_EMBEDDING_ENABLED', false),
    provider: embeddingProvider,
    localFallback: bool(env, 'BACKEND_AI_EMBEDDING_LOCAL_FALLBACK', true),
    remote: {
      ...embeddingRemoteBase,
      revision: text(env, 'BACKEND_AI_EMBEDDING_API_REVISION'),
    },
    batchSize: num(env, 'BACKEND_AI_EMBEDDING_API_BATCH_SIZE', 8, 1, 256, true),
    maxLength: optionalNum(
      env,
      'BACKEND_AI_EMBEDDING_API_MAX_LENGTH',
      1,
      65_536,
    ),
    outputDimension: optionalNum(
      env,
      'BACKEND_AI_EMBEDDING_API_OUTPUT_DIMENSION',
      1,
      65_536,
    ),
    normalize: bool(env, 'BACKEND_AI_EMBEDDING_API_NORMALIZE', true),
  };
  if (embedding.enabled && embedding.provider === 'anthropic') {
    throw new Error(
      'EMBEDDING_CONFIG_INVALID: anthropic has no embeddings endpoint',
    );
  }
  if (embedding.enabled && embedding.provider === 'openai-compatible') {
    if (embedding.remote.protocol === 'anthropic') {
      throw new Error(
        'EMBEDDING_CONFIG_INVALID: anthropic has no embeddings endpoint',
      );
    }
    assertExplicitRemote(
      'EMBEDDING',
      embedding.provider,
      embedding.remote,
      true,
    );
  }

  const systemOne: AiSystemOneConfig = {
    enabled: bool(env, 'BACKEND_SYSTEMONE_ENABLED', false),
    baseUrl: validatedUrl(
      'BACKEND_SYSTEMONE_API_BASE_URL',
      text(env, 'BACKEND_SYSTEMONE_API_BASE_URL'),
    ),
    key: text(env, 'BACKEND_SYSTEMONE_API_KEY'),
    model: text(env, 'BACKEND_SYSTEMONE_API_MODEL'),
    timeoutMs:
      num(env, 'BACKEND_SYSTEMONE_API_TIMEOUT_SECONDS', 30, 1, 300) * 1000,
    concurrency: num(env, 'BACKEND_SYSTEMONE_API_CONCURRENCY', 8, 1, 64, true),
    requirementUnsupportedConfidence: num(
      env,
      'BACKEND_SYSTEMONE_REQUIREMENT_UNSUPPORTED_CONFIDENCE',
      0.8,
      0.5,
      1,
    ),
    skillRejectProbability: num(
      env,
      'BACKEND_SYSTEMONE_SKILL_REJECT_PROBABILITY',
      0.15,
      0,
      0.5,
    ),
  };
  if (
    systemOne.enabled &&
    (!systemOne.baseUrl || !systemOne.key || !systemOne.model)
  ) {
    throw new Error(
      'SYSTEMONE_CONFIG_INVALID: BACKEND_SYSTEMONE_API_BASE_URL, BACKEND_SYSTEMONE_API_KEY and BACKEND_SYSTEMONE_API_MODEL are required when BACKEND_SYSTEMONE_ENABLED=true',
    );
  }

  return {
    ai: {
      baseUrl: env.BACKEND_AI_BASE_URL ?? 'http://localhost:8000',
      timeoutMs: Number(env.BACKEND_AI_REQUEST_TIMEOUT_MS ?? 30000),
      recommendationTimeoutMs: Number(
        env.BACKEND_AI_RECOMMENDATION_TIMEOUT_MS ?? 135000,
      ),
      staleRunAfterMs: num(
        env,
        'BACKEND_AI_STALE_RUN_AFTER_MS',
        tuning.staleRunAfterMs,
        MIN_STALE_RUN_AFTER_MS,
        86_400_000,
        true,
      ),
      recommendationCorpusMaxJobs: num(
        env,
        'BACKEND_AI_RECOMMENDATION_CORPUS_MAX_JOBS',
        2000,
        1,
        20_000,
        true,
      ),
      serviceApiKey: rawKey || undefined,
      anthropicVersion,
      llm,
      ocr,
      embedding,
      systemOne,
    },
  };
};
