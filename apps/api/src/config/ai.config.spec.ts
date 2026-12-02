import { afterEach, describe, expect, it } from '@jest/globals';
import { aiConfig } from './ai.config';

const original = { ...process.env };

function setEnv(values: Record<string, string>) {
  for (const key of Object.keys(process.env)) {
    if (
      key.startsWith('BACKEND_AI_') ||
      key.startsWith('BACKEND_SYSTEMONE_') ||
      key === 'AI_SERVICE_API_KEY'
    ) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, values);
}

afterEach(() => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, original);
});

describe('aiConfig', () => {
  it('defaults to disabled capabilities with documented budgets', () => {
    setEnv({});
    const { ai } = aiConfig();
    expect(ai.llm).toMatchObject({
      enabled: false,
      provider: 'auto',
      localFallback: true,
      recommendationMaxNewTokens: 3072,
      recommendationTimeoutMs: 120_000,
    });
    expect(ai.llm.remote).toMatchObject({
      reasoningEffort: 'max',
      maxContextLength: 1_100_000,
      structuredOutput: 'json_schema',
      timeoutMs: 300_000,
      temperature: 0.1,
      cooldownMs: 30_000,
    });
    expect(ai.ocr.remote.budgetRatio).toBe(0.6);
  });

  it('bounds the stale-run window and the recommendation corpus size', () => {
    setEnv({});
    expect(aiConfig().ai).toMatchObject({
      staleRunAfterMs: 300_000,
      recommendationCorpusMaxJobs: 2000,
    });
    setEnv({
      BACKEND_AI_STALE_RUN_AFTER_MS: '45000',
      BACKEND_AI_RECOMMENDATION_CORPUS_MAX_JOBS: '500',
    });
    expect(aiConfig().ai).toMatchObject({
      staleRunAfterMs: 45_000,
      recommendationCorpusMaxJobs: 500,
    });
    setEnv({ BACKEND_AI_STALE_RUN_AFTER_MS: '29999' });
    expect(() => aiConfig()).toThrow('BACKEND_AI_STALE_RUN_AFTER_MS');
    setEnv({ BACKEND_AI_RECOMMENDATION_CORPUS_MAX_JOBS: '0' });
    expect(() => aiConfig()).toThrow(
      'BACKEND_AI_RECOMMENDATION_CORPUS_MAX_JOBS',
    );
  });

  it('lets per-capability endpoints override the shared endpoint and maps legacy names', () => {
    setEnv({
      BACKEND_AI_API_BASE_URL: 'https://shared.example/v1/',
      BACKEND_AI_API_KEY: 'shared-key',
      BACKEND_AI_LLM_API_BASE_URL: 'https://llm.example',
      BACKEND_AI_LLM_API_MODEL: 'm',
      BACKEND_AI_LLM_PROVIDER: 'huggingface',
      BACKEND_AI_OCR_PROVIDER: 'vision_vlm',
      BACKEND_AI_EMBEDDING_PROVIDER: 'sentence-transformers',
    });
    const { ai } = aiConfig();
    expect(ai.llm.remote.baseUrl).toBe('https://llm.example');
    expect(ai.llm.remote.key).toBe('shared-key');
    expect(ai.ocr.remote.baseUrl).toBe('https://shared.example/v1');
    expect(ai.llm.provider).toBe('local');
    expect(ai.ocr.provider).toBe('local');
    expect(ai.embedding.provider).toBe('local');
  });

  it('rejects explicit remote providers without URL or model', () => {
    setEnv({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'anthropic',
    });
    expect(() => aiConfig()).toThrow(/requires API base URL and model/);
  });

  it('rejects anthropic for embeddings and credentials in URLs', () => {
    setEnv({
      BACKEND_AI_EMBEDDING_ENABLED: 'true',
      BACKEND_AI_EMBEDDING_PROVIDER: 'anthropic',
    });
    expect(() => aiConfig()).toThrow(/EMBEDDING_CONFIG_INVALID/);
    setEnv({ BACKEND_AI_API_BASE_URL: 'https://u:p@host.example' });
    expect(() => aiConfig()).toThrow(/without credentials/);
  });

  it('rejects out-of-range numbers', () => {
    setEnv({ BACKEND_AI_LLM_API_TEMPERATURE: '9' });
    expect(() => aiConfig()).toThrow(/BACKEND_AI_LLM_API_TEMPERATURE/);
  });

  it('keeps System One off by default and parses its documented settings', () => {
    setEnv({});
    expect(aiConfig().ai.systemOne).toMatchObject({
      enabled: false,
      timeoutMs: 30_000,
      concurrency: 8,
      requirementUnsupportedConfidence: 0.8,
      skillRejectProbability: 0.15,
    });
    setEnv({
      BACKEND_SYSTEMONE_ENABLED: 'true',
      BACKEND_SYSTEMONE_API_BASE_URL: 'https://api.typesafe.example/v1/',
      BACKEND_SYSTEMONE_API_KEY: 'k',
      BACKEND_SYSTEMONE_API_MODEL: 'jev-1.14.0',
      BACKEND_SYSTEMONE_REQUIREMENT_UNSUPPORTED_CONFIDENCE: '0.9',
    });
    expect(aiConfig().ai.systemOne).toMatchObject({
      enabled: true,
      baseUrl: 'https://api.typesafe.example/v1',
      model: 'jev-1.14.0',
      requirementUnsupportedConfidence: 0.9,
    });
  });

  it('requires every System One credential when it is enabled and bounds its thresholds', () => {
    setEnv({
      BACKEND_SYSTEMONE_ENABLED: 'true',
      BACKEND_SYSTEMONE_API_KEY: 'k',
    });
    expect(() => aiConfig()).toThrow(/SYSTEMONE_CONFIG_INVALID/);
    setEnv({ BACKEND_SYSTEMONE_SKILL_REJECT_PROBABILITY: '0.9' });
    expect(() => aiConfig()).toThrow(
      /BACKEND_SYSTEMONE_SKILL_REJECT_PROBABILITY/,
    );
  });
});
