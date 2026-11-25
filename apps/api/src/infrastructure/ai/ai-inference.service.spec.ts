import { createHash } from 'node:crypto';
import type { LocalModelIdentity } from '@hiresense/types';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { aiConfig } from '../../config/ai.config';
import { AiClientError } from './ai-client.error';
import type { AiClientService } from './ai-client.service';
import { AiInferenceService } from './ai-inference.service';
import type {
  InferenceGenerationPlan,
  InferenceModelIdentity,
  InferenceTarget,
} from './inference.types';
import { AnthropicProvider } from './providers/anthropic.provider';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.provider';
import { FakeHttpServer, type FakeHandler } from './testing/fake-http-server';

const servers: FakeHttpServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function serve(handler: FakeHandler): Promise<FakeHttpServer> {
  const server = await FakeHttpServer.start(handler);
  servers.push(server);
  return server;
}

const localIdentity: LocalModelIdentity = {
  provider: 'huggingface',
  model: 'Qwen/Qwen2.5-1.5B-Instruct',
  revision: 'a'.repeat(40),
  device: 'cuda:0',
  dtype: 'bfloat16',
  configHash: 'b'.repeat(64),
  maxContextLength: 32768,
  decoder: {
    algorithm: 'lmfe',
    dependency: 'lm-format-enforcer',
    version: '0.11.3',
  },
};

function build(env: Record<string, string>) {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env))
    if (key.startsWith('BACKEND_AI_')) delete process.env[key];
  Object.assign(process.env, env);
  let ai: Record<string, unknown>;
  try {
    ai = aiConfig().ai;
  } finally {
    process.env = saved;
  }
  const config = {
    getOrThrow: (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)?.[part],
          { ai },
        );
      if (value === undefined) throw new Error(`missing ${key}`);
      return value;
    },
  } as unknown as ConfigService;
  const client = {
    getLocalLlmProfile: jest.fn(
      async (
        _metadata?: unknown,
        _initialize?: boolean,
        _timeoutMs?: number,
      ) => ({
        state: 'READY' as const,
        configuredFingerprint: 'f'.repeat(64),
        profile: localIdentity,
      }),
    ),
    generateLocal: jest.fn(async () => ({
      text: '{"local":true}',
      tokensGenerated: 5,
      finishReason: 'stop' as const,
      identity: localIdentity,
    })),
    countLocalTokens: jest.fn(
      async (_input?: unknown, _metadata?: unknown) => ({
        tokens: 42,
        identity: localIdentity,
      }),
    ),
    checkLocalReady: jest.fn(async () => undefined),
    getLocalLimits: jest.fn(async () => ({
      llm: { maxNewTokens: 1536, temperature: 0.1, timeoutMs: 25_000 },
      ocr: { timeoutMs: 35_000 },
    })),
    embed: jest.fn(async () => ({
      profile: { local: true },
      task: 'generic',
      embeddings: [],
    })),
    getEmbeddingProfile: jest.fn(async () => ({ local: 'metadata' })),
    prepareEmbeddingProfile: jest.fn(async () => ({ local: 'prepared' })),
  };
  const service = new AiInferenceService(
    config,
    client as unknown as AiClientService,
    new OpenAiCompatibleProvider(),
    new AnthropicProvider(config),
  );
  return { service, client };
}

function remoteEnv(
  server: FakeHttpServer,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    BACKEND_AI_LLM_ENABLED: 'true',
    BACKEND_AI_API_BASE_URL: `${server.url}/v1`,
    BACKEND_AI_API_KEY: 'sk-shared-secret',
    BACKEND_AI_LLM_API_MODEL: 'gpt-test',
    BACKEND_AI_LLM_API_REVISION: 'deploy-1',
    ...extra,
  };
}

const okChat = {
  json: {
    choices: [
      {
        finish_reason: 'stop',
        message: { content: '{"remote":true}' },
      },
    ],
    usage: { completion_tokens: 3 },
  },
};

type Seen = {
  target: InferenceTarget;
  profile: InferenceModelIdentity;
  remainingMs: number;
};

function plan(
  seen: Seen[] = [],
  purpose: InferenceGenerationPlan['purpose'] = 'resume',
): InferenceGenerationPlan {
  return {
    purpose,
    buildRequest: async (target, profile, remainingMs) => {
      seen.push({ target, profile, remainingMs });
      return {
        messages: [
          { role: 'system', content: 'Return JSON' },
          { role: 'user', content: 'CV' },
        ],
        maxNewTokens: 256,
        temperature: 0.1,
        timeoutMs: 100_000,
      };
    },
  };
}

async function rejection(promise: Promise<unknown>): Promise<AiClientError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiClientError);
    return error as AiClientError;
  }
  throw new Error('expected rejection');
}

describe('AiInferenceService.generate', () => {
  it('calls an explicit openai-compatible provider directly with the effective identity', async () => {
    const server = await serve(() => okChat);
    const { service, client } = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    const seen: Seen[] = [];
    const result = await service.generate(plan(seen), { requestId: 'trace-1' });
    expect(result).toMatchObject({
      text: '{"remote":true}',
      tokensGenerated: 3,
      finishReason: 'stop',
      target: 'openai-compatible',
      identity: {
        provider: 'openai-compatible',
        model: 'gpt-test',
        revision: 'deploy-1',
        device: 'remote',
        dtype: 'api',
      },
    });
    expect(seen[0]?.target).toBe('openai-compatible');
    expect(seen[0]?.remainingMs).toBeGreaterThan(0);
    // Node → provider only: the local Python service is never involved.
    expect(client.getLocalLlmProfile).not.toHaveBeenCalled();
    expect(client.generateLocal).not.toHaveBeenCalled();
    expect(server.requests[0]?.url).toBe('/v1/chat/completions');
    expect(server.requests[0]?.headers['x-request-id']).toBe('trace-1');
    expect(server.requests[0]?.headers.authorization).toBe(
      'Bearer sk-shared-secret',
    );
  });

  it('calls Anthropic with x-api-key and no Bearer', async () => {
    const server = await serve(() => ({
      json: {
        content: [{ type: 'text', text: '{"a":1}' }],
        stop_reason: 'end_turn',
      },
    }));
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_LLM_PROVIDER: 'anthropic',
        BACKEND_AI_API_BASE_URL: server.url,
      }),
    );
    const result = await service.generate(plan());
    expect(result.target).toBe('anthropic');
    expect(result.identity.provider).toBe('anthropic');
    expect(server.requests[0]?.url).toBe('/v1/messages');
    expect(server.requests[0]?.headers['x-api-key']).toBe('sk-shared-secret');
    expect(server.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('uses the local gateway for provider local and reports the actual identity', async () => {
    const { service, client } = build({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'local',
    });
    const seen: Seen[] = [];
    const result = await service.generate(plan(seen));
    expect(result).toMatchObject({ target: 'local', identity: localIdentity });
    expect(seen[0]?.profile).toBe(localIdentity);
    const [sent] = client.generateLocal.mock.calls[0] as unknown as [
      { timeoutMs: number; maxNewTokens: number },
    ];
    expect(sent.maxNewTokens).toBe(256);
    // resume budget (25s) bounds the request even though the plan asked for 100s
    expect(sent.timeoutMs).toBeLessThanOrEqual(25_000);
    expect(sent.timeoutMs).toBeGreaterThan(20_000);
  });

  it('refuses a local runtime that is not READY and a disabled LLM', async () => {
    const { service, client } = build({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'local',
    });
    client.getLocalLlmProfile.mockResolvedValueOnce({
      state: 'LOADING',
      configuredFingerprint: 'f'.repeat(64),
      profile: null,
    } as never);
    expect((await rejection(service.generate(plan()))).code).toBe(
      'LLM_RUNTIME_LOADING',
    );
    expect(client.generateLocal).not.toHaveBeenCalled();

    const off = build({ BACKEND_AI_LLM_PROVIDER: 'local' });
    expect((await rejection(off.service.generate(plan()))).code).toBe(
      'LLM_DISABLED',
    );
  });

  it('auto: fails over to local on outage, then cools down without touching the remote', async () => {
    const server = await serve(() => ({ status: 503, body: 'down' }));
    const { service, client } = build(remoteEnv(server));
    expect(service.llmRoute()).toEqual({
      primary: 'openai-compatible',
      fallback: 'local',
    });
    const seen: Seen[] = [];
    const first = await service.generate(plan(seen));
    expect(first).toMatchObject({ target: 'local', identity: localIdentity });
    expect(seen.map((item) => item.target)).toEqual([
      'openai-compatible',
      'local',
    ]);
    expect(server.requests).toHaveLength(1);
    // cooldown: the remote is skipped, the primary target is local now
    expect(service.llmRoute()).toEqual({ primary: 'local', fallback: null });
    await service.generate(plan());
    expect(server.requests).toHaveLength(1);
    expect(client.generateLocal).toHaveBeenCalledTimes(2);
  });

  it('shares one deadline: the fallback only gets what the remote attempt left', async () => {
    const server = await serve(() => ({ ...okChat, delayMs: 1500 }));
    const { service, client } = build(
      remoteEnv(server, {
        BACKEND_AI_LLM_API_TIMEOUT_SECONDS: '1',
        BACKEND_AI_LLM_API_BUDGET_RATIO: '0.1',
      }),
    );
    const seen: Seen[] = [];
    await service.generate(plan(seen));
    // remote slice = 10% of the 1s budget; local gets the remainder, never a reset budget
    expect(seen[0]?.remainingMs).toBeLessThanOrEqual(100);
    const [sent] = client.generateLocal.mock.calls[0] as unknown as [
      { timeoutMs: number },
    ];
    expect(sent.timeoutMs).toBeLessThan(1000);
    expect(sent.timeoutMs).toBeGreaterThan(500);
  });

  it('does not fail over for invalid remote output or config', async () => {
    const server = await serve(() => ({ body: 'not json' }));
    const { service, client } = build(remoteEnv(server));
    expect((await rejection(service.generate(plan()))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
    expect(client.generateLocal).not.toHaveBeenCalled();
    // an invalid response does not open the cooldown either
    expect(service.llmRoute().primary).toBe('openai-compatible');

    const auth = await serve(() => ({ status: 401 }));
    const second = build(remoteEnv(auth));
    expect((await rejection(second.service.generate(plan()))).code).toBe(
      'LLM_CONFIG_INVALID',
    );
    expect(second.client.generateLocal).not.toHaveBeenCalled();
  });

  it('explicit remote never fails over; auto without local fallback surfaces the outage', async () => {
    const server = await serve(() => ({ status: 500 }));
    const explicit = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    expect((await rejection(explicit.service.generate(plan()))).code).toBe(
      'AI_UNAVAILABLE',
    );
    expect(explicit.client.generateLocal).not.toHaveBeenCalled();
    const strict = build(
      remoteEnv(server, { BACKEND_AI_LLM_LOCAL_FALLBACK: 'false' }),
    );
    expect((await rejection(strict.service.generate(plan()))).code).toBe(
      'AI_UNAVAILABLE',
    );
    expect(strict.client.generateLocal).not.toHaveBeenCalled();
    // no fallback → no cooldown: the next call still tries the remote
    expect(strict.service.llmRoute().primary).toBe('openai-compatible');
  });

  it('auto without a configured remote uses local only', async () => {
    const { service, client } = build({ BACKEND_AI_LLM_ENABLED: 'true' });
    expect(service.llmRoute()).toEqual({ primary: 'local', fallback: null });
    await service.generate(plan());
    expect(client.generateLocal).toHaveBeenCalledTimes(1);
  });

  it('allows one active remote call plus bounded waiters and rejects beyond them', async () => {
    const server = await serve(() => ({ ...okChat, delayMs: 150 }));
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_LLM_PROVIDER: 'openai-compatible',
        BACKEND_AI_LLM_API_CONCURRENCY: '1',
      }),
    );
    const queued = Array.from({ length: 5 }, () => service.generate(plan()));
    const overflow = rejection(service.generate(plan()));
    expect((await overflow).code).toBe('LLM_BUSY');
    await Promise.all(queued);
    expect(server.requests).toHaveLength(5);
    expect(server.maxConcurrent).toBe(1);
    // the slot is free again
    await expect(service.generate(plan())).resolves.toMatchObject({
      target: 'openai-compatible',
    });
  });

  it('runs remote LLM calls concurrently up to the configured limit', async () => {
    const server = await serve(() => ({ ...okChat, delayMs: 100 }));
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_LLM_PROVIDER: 'openai-compatible',
        BACKEND_AI_LLM_API_CONCURRENCY: '3',
      }),
    );
    await Promise.all(
      Array.from({ length: 6 }, () => service.generate(plan())),
    );
    expect(server.requests).toHaveLength(6);
    expect(server.maxConcurrent).toBe(3);
  });

  it('applies per-purpose budgets to local and shared remote deadline for resume', async () => {
    const { service } = build({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'local',
    });
    const seen: Seen[] = [];
    await service.generate(plan(seen, 'recommendation'));
    // recommendation budget is 120s, but profile fetch consumed none of it
    expect(seen[0]?.remainingMs).toBeGreaterThan(100_000);
  });
});

describe('AiInferenceService profiles and token counts', () => {
  it('reports remote READY profile, local delegation and DISABLED', async () => {
    const server = await serve(() => okChat);
    const remote = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    const profile = await remote.service.getLlmProfile();
    expect(profile.state).toBe('READY');
    expect(profile.profile).toMatchObject({
      provider: 'openai-compatible',
      device: 'remote',
      dtype: 'api',
    });
    expect(profile.configuredFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(profile)).not.toContain('sk-shared-secret');

    const local = build({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'local',
    });
    await local.service.getLlmProfile(undefined, true);
    expect(local.client.getLocalLlmProfile).toHaveBeenCalledWith(
      undefined,
      true,
    );

    const off = build({});
    expect((await off.service.getLlmProfile()).state).toBe('DISABLED');
  });

  it('estimates remote tokens as ceil(UTF-8 bytes/3) including schema overhead; local uses the tokenizer', async () => {
    const server = await serve(() => okChat);
    const { service, client } = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    const messages = [{ role: 'user' as const, content: 'Xin chào' }];
    const rendered = '<|im_start|>user\nXin chào<|im_end|>\n';
    const plain = await service.countTokens({
      target: 'openai-compatible',
      purpose: 'resume',
      messages,
    });
    expect(plain.tokens).toBe(Math.ceil(Buffer.byteLength(rendered) / 3));
    const withSchema = await service.countTokens({
      target: 'openai-compatible',
      purpose: 'resume',
      messages,
      jsonSchema: { type: 'object' },
    });
    expect(withSchema.tokens).toBeGreaterThan(plain.tokens);
    expect(withSchema.identity).toMatchObject({ device: 'remote' });

    const local = await service.countTokens({
      target: 'local',
      purpose: 'recommendation',
      messages,
      assistantPrefix: '```json\n',
    });
    expect(local).toEqual({ tokens: 42, identity: localIdentity });
    expect(client.countLocalTokens).toHaveBeenCalledWith(
      { messages, assistantPrefix: '```json\n' },
      undefined,
    );
  });

  it('reserves PDF budget from text tokens and pages, never from base64 length, and refuses local documents', async () => {
    const server = await serve(() => okChat);
    const { service, client } = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    const messages = [{ role: 'user' as const, content: 'Xin chào' }];
    const document = (base64Data: string) => ({
      filename: 'resume.pdf' as const,
      mediaType: 'application/pdf' as const,
      base64Data,
      pageCount: 3,
      sourceTextTokens: 1000,
    });
    const plain = await service.countTokens({
      target: 'openai-compatible',
      purpose: 'resume',
      messages,
    });
    const small = await service.countTokens({
      target: 'openai-compatible',
      purpose: 'resume',
      messages,
      document: document('JVBERg=='),
    });
    const huge = await service.countTokens({
      target: 'openai-compatible',
      purpose: 'resume',
      messages,
      document: document('A'.repeat(5_000_000)),
    });
    expect(small.tokens).toBe(plain.tokens + 1000 + 3 * 8192);
    expect(huge.tokens).toBe(small.tokens);

    const local = await rejection(
      service.countTokens({
        target: 'local',
        purpose: 'resume',
        messages,
        document: document('JVBERg=='),
      }),
    );
    expect(local).toMatchObject({
      code: 'AI_INVALID_REQUEST',
      statusCode: 422,
    });
    expect(client.countLocalTokens).not.toHaveBeenCalled();
  });

  it('forwards a document to the remote provider but never to the local gateway', async () => {
    const server = await serve(() => okChat);
    const remote = build(
      remoteEnv(server, { BACKEND_AI_LLM_PROVIDER: 'openai-compatible' }),
    );
    const withDocument = (): InferenceGenerationPlan => ({
      purpose: 'resume',
      buildRequest: async () => ({
        messages: [{ role: 'user', content: 'CV' }],
        document: {
          filename: 'resume.pdf',
          mediaType: 'application/pdf',
          base64Data: 'JVBERg==',
          pageCount: 1,
          sourceTextTokens: 1,
        },
        maxNewTokens: 256,
        temperature: 0.1,
        timeoutMs: 100_000,
      }),
    });
    await remote.service.generate(withDocument());
    const sent = server.requests[0]?.json() ?? {};
    expect(sent.messages[0].content[1]).toMatchObject({ type: 'file' });

    const local = build({
      BACKEND_AI_LLM_ENABLED: 'true',
      BACKEND_AI_LLM_PROVIDER: 'local',
    });
    const error = await rejection(local.service.generate(withDocument()));
    expect(error.code).toBe('AI_INVALID_REQUEST');
    expect(local.client.generateLocal).not.toHaveBeenCalled();
  });
});

describe('AiInferenceService readiness', () => {
  const allEnabled = {
    BACKEND_AI_LLM_ENABLED: 'true',
    BACKEND_AI_OCR_ENABLED: 'true',
    BACKEND_AI_EMBEDDING_ENABLED: 'true',
  };

  it('requires every enabled capability when all primaries are local', () => {
    const { service } = build({
      ...allEnabled,
      BACKEND_AI_LLM_PROVIDER: 'local',
      BACKEND_AI_OCR_PROVIDER: 'local',
      BACKEND_AI_EMBEDDING_PROVIDER: 'local',
    });
    expect(service.requiredLocalCapabilities()).toEqual([
      'pdf',
      'llm',
      'ocr',
      'embeddings',
    ]);
  });

  it('always requires pdf and nothing for disabled capabilities', () => {
    expect(build({}).service.requiredLocalCapabilities()).toEqual(['pdf']);
  });

  it('auto without a configured remote counts as local', () => {
    expect(build(allEnabled).service.requiredLocalCapabilities()).toEqual([
      'pdf',
      'llm',
      'ocr',
      'embeddings',
    ]);
  });

  it('skips remote primaries and re-requires local while the remote is cooling down', async () => {
    const server = await serve(() => ({ status: 503 }));
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_OCR_ENABLED: 'true',
        BACKEND_AI_OCR_API_MODEL: 'vision',
      }),
    );
    expect(service.requiredLocalCapabilities()).toEqual(['pdf']);
    await service.generate(plan());
    expect(service.requiredLocalCapabilities()).toEqual(['pdf', 'llm']);
    service.reportRemoteFailure('ocr');
    expect(service.requiredLocalCapabilities()).toEqual(['pdf', 'llm', 'ocr']);
    service.reportRemoteSuccess('ocr');
    expect(service.requiredLocalCapabilities()).toEqual(['pdf', 'llm']);
  });

  it('explicit remote providers never require their local model', () => {
    const server = { url: 'http://127.0.0.1:1' } as FakeHttpServer;
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_LLM_PROVIDER: 'anthropic',
        BACKEND_AI_OCR_ENABLED: 'true',
        BACKEND_AI_OCR_PROVIDER: 'openai-compatible',
        BACKEND_AI_OCR_API_MODEL: 'vision',
      }),
    );
    expect(service.requiredLocalCapabilities()).toEqual(['pdf']);
  });

  it('checkReady defaults to required local capabilities and filters explicit ones', async () => {
    const { service, client } = build({
      ...allEnabled,
      BACKEND_AI_LLM_PROVIDER: 'local',
      BACKEND_AI_OCR_PROVIDER: 'local',
      BACKEND_AI_EMBEDDING_PROVIDER: 'local',
    });
    await service.checkReady();
    await service.checkReady(['llm']);
    await service.checkReady(['embeddings', 'ocr'], { requestId: 'r' });
    expect(client.checkLocalReady.mock.calls).toEqual([
      [['pdf', 'llm', 'ocr', 'embeddings'], undefined],
      [['pdf', 'llm'], undefined],
      [['pdf', 'ocr', 'embeddings'], { requestId: 'r' }],
    ]);
  });
});

describe('AiInferenceService.transcribeImage', () => {
  it('makes one remote attempt and returns an OCR identity without secrets', async () => {
    const server = await serve(() => ({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: '{"text":"Hello","uncertain":false}' },
          },
        ],
      },
    }));
    const { service } = build(
      remoteEnv(server, {
        BACKEND_AI_OCR_ENABLED: 'true',
        BACKEND_AI_OCR_API_MODEL: 'vision',
      }),
    );
    const result = await service.transcribeImage({
      png: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]),
      provider: 'openai-compatible',
      timeoutMs: 2000,
    });
    expect(result).toMatchObject({
      text: 'Hello',
      uncertain: false,
      identity: {
        provider: 'openai-compatible',
        model: 'vision',
        revision: null,
      },
    });
    expect(result.identity.configHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result.identity)).not.toContain('sk-shared');
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.json().model as string).toBe('vision');
  });
});

describe('AiInferenceService embeddings', () => {
  function embeddingServer(status = 200) {
    return serve((request) => {
      const input = request.json().input as string[];
      return status === 200
        ? {
            json: {
              data: input.map((_, index) => ({ index, embedding: [3, 4] })),
            },
          }
        : { status };
    });
  }

  const embeddingEnv = (
    server: FakeHttpServer,
    extra: Record<string, string> = {},
  ) => ({
    BACKEND_AI_EMBEDDING_ENABLED: 'true',
    BACKEND_AI_API_BASE_URL: `${server.url}/v1`,
    BACKEND_AI_API_KEY: 'sk-shared-secret',
    BACKEND_AI_EMBEDDING_API_MODEL: 'text-embedding-x',
    BACKEND_AI_EMBEDDING_API_OUTPUT_DIMENSION: '2',
    BACKEND_AI_EMBEDDING_API_MAX_LENGTH: '512',
    ...extra,
  });

  it('embeds remotely with a versioned backend identity and input hashes', async () => {
    const server = await embeddingServer();
    const { service, client } = build(
      embeddingEnv(server, {
        BACKEND_AI_EMBEDDING_PROVIDER: 'openai-compatible',
      }),
    );
    const response = await service.embed({
      texts: ['a', 'b'],
      task: 'retrieval_query',
    });
    expect(response.task).toBe('retrieval_query');
    expect(response.embeddings.map((item) => item.vector)).toEqual([
      [0.6, 0.8],
      [0.6, 0.8],
    ]);
    expect(response.embeddings[0]?.inputHash).toBe(
      createHash('sha256').update('a').digest('hex'),
    );
    expect(response.profile).toMatchObject({
      provider: 'openai-compatible',
      model: 'text-embedding-x',
      device: 'remote',
      dtype: 'api',
      outputDimension: 2,
      maxLength: 512,
      normalized: true,
    });
    expect(client.embed).not.toHaveBeenCalled();
    const profile = await service.getEmbeddingProfile();
    expect(profile).toEqual(response.profile);
    // versioned and secret-free: changing the dimension changes the hash
    const other = build(
      embeddingEnv(server, {
        BACKEND_AI_EMBEDDING_PROVIDER: 'openai-compatible',
        BACKEND_AI_EMBEDDING_API_OUTPUT_DIMENSION: '3',
      }),
    );
    expect((await other.service.getEmbeddingProfile()).configHash).not.toBe(
      profile.configHash,
    );
  });

  it('auto: falls back to local on outage and reports local identity from the tool', async () => {
    const server = await embeddingServer(503);
    const { service, client } = build(embeddingEnv(server));
    const response = await service.embed({ texts: ['a'] });
    expect(response.profile).toEqual({ local: true });
    expect(client.embed).toHaveBeenCalledTimes(1);
    expect(service.embeddingRoute().primary).toBe('local');
    await service.embed({ texts: ['a'] });
    expect(server.requests).toHaveLength(1);
  });

  it('shared Anthropic without an explicit embedding model stays local; explicit anthropic is a config error', async () => {
    const { service, client } = build({
      BACKEND_AI_EMBEDDING_ENABLED: 'true',
      BACKEND_AI_API_PROVIDER: 'anthropic',
      BACKEND_AI_API_BASE_URL: 'https://api.anthropic.com',
      BACKEND_AI_API_KEY: 'k',
    });
    expect(service.embeddingRoute()).toEqual({
      primary: 'local',
      fallback: null,
    });
    await service.embed({ texts: ['x'] });
    expect(client.embed).toHaveBeenCalledTimes(1);
    await service.getEmbeddingProfile(undefined, true);
    expect(client.prepareEmbeddingProfile).toHaveBeenCalledTimes(1);

    expect(() =>
      build({
        BACKEND_AI_EMBEDDING_ENABLED: 'true',
        BACKEND_AI_EMBEDDING_PROVIDER: 'anthropic',
      }),
    ).toThrow('EMBEDDING_CONFIG_INVALID');
  });

  it('refuses to run when embeddings are disabled', async () => {
    const { service } = build({});
    expect((await rejection(service.embed({ texts: ['x'] }))).code).toBe(
      'EMBEDDINGS_DISABLED',
    );
  });
});
