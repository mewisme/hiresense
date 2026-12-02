import type { LocalModelIdentity } from '@hiresense/types';
import { afterEach, describe, expect, it } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';
import { FakeHttpServer, type FakeHandler } from './testing/fake-http-server';

const servers: FakeHttpServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const identity: LocalModelIdentity = {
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

async function setup(handler: FakeHandler) {
  const server = await FakeHttpServer.start(handler);
  servers.push(server);
  const config = {
    getOrThrow: (key: string) =>
      key === 'ai.baseUrl' ? `${server.url}/` : 2000,
    get: (key: string) =>
      key === 'ai.serviceApiKey'
        ? 'service-key-0123456789abcdef0123456789'
        : undefined,
  } as unknown as ConfigService;
  return { server, client: new AiClientService(config) };
}

const file = {
  file: Buffer.from('%PDF-1.7'),
  filename: 'cv.pdf',
  contentType: 'application/pdf',
};
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);

async function rejection(promise: Promise<unknown>): Promise<AiClientError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiClientError);
    return error as AiClientError;
  }
  throw new Error('expected rejection');
}

describe('AiClientService local inference transport', () => {
  it('posts generation requests with service auth and validates the response', async () => {
    const { server, client } = await setup(() => ({
      json: {
        text: '{"a":1}',
        tokensGenerated: 4,
        finishReason: 'stop',
        identity,
      },
    }));
    const request = {
      messages: [{ role: 'user' as const, content: 'hi' }],
      assistantPrefix: '```json\n',
      jsonSchema: { type: 'object' },
      maxNewTokens: 64,
      temperature: 0.1,
      timeoutMs: 1000,
    };
    await expect(
      client.generateLocal(request, { requestId: 'rq' }),
    ).resolves.toMatchObject({
      text: '{"a":1}',
      identity,
    });
    expect(server.requests[0]?.url).toBe('/v2/inference/generate');
    expect(server.requests[0]?.headers.authorization).toBe(
      'Bearer service-key-0123456789abcdef0123456789',
    );
    expect(server.requests[0]?.headers['x-request-id']).toBe('rq');
    expect(server.requests[0]?.json()).toEqual(request);
  });

  it('rejects malformed generation, token-count and profile payloads', async () => {
    const replies = [
      {
        json: {
          text: 'x',
          tokensGenerated: null,
          finishReason: 'done',
          identity,
        },
      },
      { json: { tokens: -1, identity } },
      { json: { state: 'READY', configuredFingerprint: 'f', profile: null } },
      {
        json: {
          state: 'LOADING',
          configuredFingerprint: 'f',
          profile: identity,
        },
      },
    ];
    let index = 0;
    const { client } = await setup(() => replies[index++] as never);
    const checks = [
      () =>
        client.generateLocal({
          messages: [],
          maxNewTokens: 1,
          temperature: 0,
          timeoutMs: 10,
        }),
      () => client.countLocalTokens({ messages: [] }),
      () => client.getLocalLlmProfile(),
      () => client.getLocalLlmProfile(),
    ];
    for (const check of checks)
      expect((await rejection(check())).code).toBe('AI_INVALID_RESPONSE');
  });

  it('reads the profile with initialize flag and accepts only READY with a profile', async () => {
    const { server, client } = await setup((request) =>
      request.url.endsWith('true')
        ? {
            json: {
              state: 'READY',
              configuredFingerprint: 'f',
              profile: identity,
            },
          }
        : {
            json: {
              state: 'UNINITIALIZED',
              configuredFingerprint: 'f',
              profile: null,
            },
          },
    );
    await expect(
      client.getLocalLlmProfile(undefined, true),
    ).resolves.toMatchObject({
      state: 'READY',
    });
    await expect(client.getLocalLlmProfile()).resolves.toMatchObject({
      state: 'UNINITIALIZED',
      profile: null,
    });
    expect(server.requests.map((request) => request.url)).toEqual([
      '/v2/inference/profile?initialize=true',
      '/v2/inference/profile?initialize=false',
    ]);
  });

  it('surfaces tool error codes from the service detail', async () => {
    const { client } = await setup(() => ({
      status: 422,
      json: { detail: { code: 'LLM_CONTEXT_TOO_LARGE', message: 'too big' } },
    }));
    const error = await rejection(client.countLocalTokens({ messages: [] }));
    expect(error).toMatchObject({
      code: 'LLM_CONTEXT_TOO_LARGE',
      statusCode: 422,
    });
  });

  it('queries local readiness by capability', async () => {
    const { server, client } = await setup(() => ({
      json: { status: 'ready' },
    }));
    await client.checkLocalReady(['pdf', 'llm']);
    await client.checkLocalReady([]);
    expect(server.requests.map((request) => request.url)).toEqual([
      '/ready?capabilities=pdf%2Cllm',
      '/ready',
    ]);
    const bad = await setup(() => ({ json: { status: 'starting' } }));
    expect((await rejection(bad.client.checkLocalReady(['pdf']))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
  });
});

describe('AiClientService PDF tool transport', () => {
  it('extracts native text with hasImages', async () => {
    const { server, client } = await setup(() => ({
      json: {
        pageCount: 1,
        warnings: [],
        pages: [{ page: 1, text: 'Hello\u00a0 world' }],
        links: [],
        hasImages: true,
      },
    }));
    await expect(client.extractPdfNativeText(file)).resolves.toMatchObject({
      hasImages: true,
      text: 'Hello world',
      textLength: 11,
      pages: [{ page: 1, start: 0, end: 11 }],
    });
    expect(server.requests[0]?.url).toBe('/v2/tools/pdf/extract-native');
    expect(server.requests[0]?.headers['content-type']).toContain(
      'multipart/form-data',
    );
  });

  it('rejects native text responses missing hasImages and manifests with bad entries', async () => {
    const replies = [
      {
        json: {
          pageCount: 1,
          warnings: [],
          pages: [],
          links: [],
        },
      },
      {
        json: {
          images: [
            { page: 0, imageIndex: 0, width: 1, height: 1, largest: true },
          ],
        },
      },
    ];
    let index = 0;
    const { client } = await setup(() => replies[index++] as never);
    expect((await rejection(client.extractPdfNativeText(file))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
    expect((await rejection(client.getPdfImageManifest(file))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
  });

  it('fetches a lossless PNG with page and imageIndex fields', async () => {
    const { server, client } = await setup(() => ({
      body: PNG,
      headers: { 'content-type': 'image/png' },
    }));
    const png = await client.getPdfImage({ ...file, page: 2, imageIndex: 1 });
    expect(Buffer.from(png)).toEqual(PNG);
    const form = await new Response(
      new Uint8Array(server.requests[0]?.body ?? []),
      {
        headers: {
          'content-type': server.requests[0]?.headers['content-type'] ?? '',
        },
      },
    ).formData();
    expect(form.get('page')).toBe('2');
    expect(form.get('imageIndex')).toBe('1');
    expect(server.requests[0]?.url).toBe('/v2/tools/pdf/image');
  });

  it('maps PDF_IMAGE_NOT_FOUND and rejects non-PNG bodies', async () => {
    const replies = [
      {
        status: 422,
        json: { detail: { code: 'PDF_IMAGE_NOT_FOUND', message: 'missing' } },
      },
      { body: Buffer.from('<html>'), headers: { 'content-type': 'image/png' } },
      { body: PNG, headers: { 'content-type': 'text/plain' } },
    ];
    let index = 0;
    const { client } = await setup(() => replies[index++] as never);
    const call = () => client.getPdfImage({ ...file, page: 9, imageIndex: 0 });
    expect(await rejection(call())).toMatchObject({
      code: 'PDF_IMAGE_NOT_FOUND',
      statusCode: 422,
    });
    expect((await rejection(call())).code).toBe('AI_INVALID_RESPONSE');
    expect((await rejection(call())).code).toBe('AI_INVALID_RESPONSE');
  });

  it('runs local OCR by selection and validates absolute page identity', async () => {
    const { server, client } = await setup(() => ({
      json: {
        text: 'Hi',
        provider: 'vision_vlm',
        warnings: [],
        pages: [{ page: 2, text: 'Hi' }],
      },
    }));
    const result = await client.ocrPdfLocal({
      ...file,
      imageSelection: 'largest',
    });
    expect(result.pages).toEqual([{ page: 2, text: 'Hi' }]);
    const form = await new Response(
      new Uint8Array(server.requests[0]?.body ?? []),
      {
        headers: {
          'content-type': server.requests[0]?.headers['content-type'] ?? '',
        },
      },
    ).formData();
    expect(form.get('imageSelection')).toBe('largest');
    expect(form.get('pageNumbers')).toBeNull();
    expect(server.requests[0]?.url).toBe('/v2/tools/ocr/pdf');
  });

  it('sends the page selection as a JSON array field', async () => {
    const { server, client } = await setup(() => ({
      json: { text: '', provider: 'tesseract', warnings: [], pages: [] },
    }));
    await client.ocrPdfLocal({
      ...file,
      imageSelection: 'largest',
      pageNumbers: [2, 5],
    });
    const form = await new Response(
      new Uint8Array(server.requests[0]?.body ?? []),
      {
        headers: {
          'content-type': server.requests[0]?.headers['content-type'] ?? '',
        },
      },
    ).formData();
    expect(form.get('pageNumbers')).toBe('[2,5]');
  });
});
