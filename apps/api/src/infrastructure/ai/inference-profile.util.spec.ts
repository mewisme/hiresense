import { afterEach, describe, expect, it } from '@jest/globals';
import { aiConfig } from '../../config/ai.config';
import {
  buildRemoteEmbeddingIdentity,
  buildRemoteLlmIdentity,
} from './inference-profile.util';

const touched: string[] = [];
const saved = new Map<string, string | undefined>();

function configure(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) {
    if (!saved.has(key)) saved.set(key, process.env[key]);
    touched.push(key);
    process.env[key] = value;
  }
  return aiConfig().ai;
}

afterEach(() => {
  for (const key of touched) {
    const previous = saved.get(key);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  touched.length = 0;
  saved.clear();
});

const BASE = {
  BACKEND_AI_API_BASE_URL: 'https://provider.example/v1',
  BACKEND_AI_API_KEY: 'sk-test',
  BACKEND_AI_LLM_ENABLED: 'true',
  BACKEND_AI_LLM_API_MODEL: 'shared-alias',
  BACKEND_AI_EMBEDDING_ENABLED: 'true',
  BACKEND_AI_EMBEDDING_API_MODEL: 'custom-embed-alias',
  BACKEND_AI_EMBEDDING_API_OUTPUT_DIMENSION: '256',
  BACKEND_AI_EMBEDDING_API_MAX_LENGTH: '512',
};

describe('remote model identity and revisions', () => {
  it('changes the LLM identity when only the pinned revision changes', () => {
    const first = configure({ ...BASE, BACKEND_AI_LLM_API_REVISION: 'rev-1' });
    const second = configure({ ...BASE, BACKEND_AI_LLM_API_REVISION: 'rev-2' });
    const a = buildRemoteLlmIdentity(first.llm, '2026-10-21');
    const b = buildRemoteLlmIdentity(second.llm, '2026-10-21');
    expect(a.model).toBe(b.model);
    expect(a.revision).toBe('rev-1');
    expect(b.revision).toBe('rev-2');
    expect(a.configHash).not.toBe(b.configHash);
  });

  it('changes the embedding identity when only the pinned revision changes', () => {
    const first = configure({
      ...BASE,
      BACKEND_AI_EMBEDDING_API_REVISION: 'rev-1',
    });
    const second = configure({
      ...BASE,
      BACKEND_AI_EMBEDDING_API_REVISION: 'rev-2',
    });
    const a = buildRemoteEmbeddingIdentity(first.embedding);
    const b = buildRemoteEmbeddingIdentity(second.embedding);
    expect(a.model).toBe(b.model);
    expect(a.revision).not.toBe(b.revision);
    expect(a.configHash).not.toBe(b.configHash);
  });

  it('treats an empty Compose-provided revision as unset', () => {
    const empty = configure({
      ...BASE,
      BACKEND_AI_LLM_API_REVISION: '',
      BACKEND_AI_EMBEDDING_API_REVISION: '',
    });
    expect(empty.llm.remote.revision).toBeUndefined();
    expect(empty.embedding.remote.revision).toBeUndefined();
    const unset = configure({
      ...BASE,
      BACKEND_AI_LLM_API_REVISION: ' ',
    });
    expect(buildRemoteLlmIdentity(empty.llm, '2026-10-21').configHash).toBe(
      buildRemoteLlmIdentity(unset.llm, '2026-10-21').configHash,
    );
  });
});
