import { describe, expect, it } from '@jest/globals';
import {
  isRecommendationLlmProfile,
  validateRecommendationProfile,
} from './recommendation-validation';

const local = {
  provider: 'huggingface',
  model: 'Qwen/Qwen2.5-1.5B-Instruct',
  revision: 'a'.repeat(40),
  device: 'cuda:0',
  dtype: 'bfloat16',
  configHash: 'b'.repeat(64),
  promptVersion: 'recommendation-pair-v8',
  schemaVersion: '1',
  maxContextLength: 32768,
  maxNewTokens: 3072,
  temperature: 0 as const,
};
const remote = {
  ...local,
  provider: 'openai-compatible',
  model: 'provider-model',
  revision: 'deployment-2026-11',
  device: 'remote',
  dtype: 'api',
  maxContextLength: 1_100_000,
};

describe('isRecommendationLlmProfile', () => {
  it('accepts current v8 and historical v7 identities for local and remote runtimes', () => {
    for (const base of [local, remote])
      for (const promptVersion of [
        'recommendation-pair-v7',
        'recommendation-pair-v8',
      ])
        expect(isRecommendationLlmProfile({ ...base, promptVersion })).toBe(
          true,
        );
    expect(
      isRecommendationLlmProfile({ ...remote, provider: 'anthropic' }),
    ).toBe(true);
  });

  it('keeps the immutable-snapshot rule for local models only', () => {
    expect(isRecommendationLlmProfile({ ...local, revision: 'main' })).toBe(
      false,
    );
    expect(isRecommendationLlmProfile({ ...local, device: 'remote' })).toBe(
      false,
    );
    expect(isRecommendationLlmProfile({ ...local, dtype: 'api' })).toBe(false);
    expect(isRecommendationLlmProfile({ ...remote, revision: 'main' })).toBe(
      true,
    );
  });

  it('requires remote identities to declare device remote and dtype api', () => {
    for (const bad of [
      { ...remote, revision: '' },
      { ...remote, device: 'cuda:0' },
      { ...remote, dtype: 'float16' },
      { ...remote, provider: '' },
    ])
      expect(isRecommendationLlmProfile(bad)).toBe(false);
  });

  it('rejects other prompt/schema versions, non-zero temperature and unbounded budgets', () => {
    for (const bad of [
      { ...local, promptVersion: 'recommendation-pair-v6' },
      { ...local, promptVersion: 'recommendation-pair-v9' },
      { ...local, schemaVersion: '2' },
      { ...local, temperature: 0.1 },
      { ...local, maxNewTokens: local.maxContextLength },
      { ...local, configHash: 'short' },
      { ...local, extra: true },
    ])
      expect(isRecommendationLlmProfile(bad)).toBe(false);
  });
});

describe('validateRecommendationProfile', () => {
  it('returns only READY profiles that pass the provider-aware check', () => {
    expect(
      validateRecommendationProfile({
        state: 'READY',
        configuredFingerprint: 'c'.repeat(64),
        profile: remote,
      }).profile,
    ).toEqual(remote);
    expect(
      validateRecommendationProfile({
        state: 'UNINITIALIZED',
        configuredFingerprint: 'c'.repeat(64),
        profile: null,
      }).profile,
    ).toBeNull();
    for (const bad of [
      { state: 'READY', configuredFingerprint: 'c'.repeat(64), profile: null },
      {
        state: 'LOADING',
        configuredFingerprint: 'c'.repeat(64),
        profile: local,
      },
      {
        state: 'READY',
        configuredFingerprint: 'c'.repeat(64),
        profile: { ...local, revision: 'main' },
      },
    ])
      expect(() => validateRecommendationProfile(bad)).toThrow(
        'invalid recommendation profile response',
      );
  });
});
