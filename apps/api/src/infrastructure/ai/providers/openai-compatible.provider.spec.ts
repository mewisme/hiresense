import { afterEach, describe, expect, it } from '@jest/globals';
import { AiClientError } from '../ai-client.error';
import { FakeHttpServer, type FakeHandler } from '../testing/fake-http-server';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import type {
  RemoteChatEndpoint,
  RemoteChatRequest,
} from './remote-provider.types';

const servers: FakeHttpServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function serve(handler: FakeHandler): Promise<FakeHttpServer> {
  const server = await FakeHttpServer.start(handler);
  servers.push(server);
  return server;
}

function completion(
  content: unknown,
  finishReason: string | null = 'stop',
  extra: Record<string, unknown> = {},
) {
  return {
    json: {
      choices: [
        { finish_reason: finishReason, message: { content, ...extra } },
      ],
      usage: { completion_tokens: 7 },
    },
  };
}

function endpoint(
  base: string,
  overrides: Partial<RemoteChatEndpoint> = {},
): RemoteChatEndpoint {
  return {
    baseUrl: base,
    key: 'sk-test-secret',
    model: 'gpt-test',
    maxTokens: 4096,
    reasoningEffort: 'max',
    ...overrides,
  };
}

function chat(
  base: string,
  overrides: Partial<RemoteChatRequest> = {},
  endpointOverrides: Partial<RemoteChatEndpoint> = {},
): RemoteChatRequest {
  return {
    endpoint: endpoint(base, endpointOverrides),
    label: 'LLM',
    messages: [
      { role: 'system', content: 'Return JSON.' },
      { role: 'user', content: 'CV text' },
    ],
    maxNewTokens: 1536,
    temperature: 0.1,
    structuredOutput: 'json_schema',
    timeoutMs: 2000,
    ...overrides,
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

describe('OpenAiCompatibleProvider.generate', () => {
  const provider = new OpenAiCompatibleProvider();

  it('posts chat completions with Bearer, capped max_tokens, effort and schema', async () => {
    const server = await serve(() => completion('{"a":1}'));
    const schema = { type: 'object', properties: { a: { type: 'number' } } };
    const result = await provider.generate(
      chat(`${server.url}/v1/`, {
        jsonSchema: schema,
        maxNewTokens: 9000,
        requestId: 'req-1',
      }),
    );
    expect(result).toEqual({
      text: '{"a":1}',
      tokensGenerated: 7,
      finishReason: 'stop',
    });
    const [request] = server.requests;
    expect(request?.url).toBe('/v1/chat/completions');
    expect(request?.headers.authorization).toBe('Bearer sk-test-secret');
    expect(request?.headers['x-request-id']).toBe('req-1');
    expect(request?.json()).toMatchObject({
      model: 'gpt-test',
      stream: false,
      temperature: 0.1,
      // min(request, configured cap) on every call
      max_tokens: 4096,
      reasoning_effort: 'max',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'response', schema, strict: false },
      },
      messages: [
        { role: 'system', content: 'Return JSON.' },
        { role: 'user', content: 'CV text' },
      ],
    });
  });

  it('appends the PDF only to the last user message and keeps the schema contract', async () => {
    const server = await serve(() => completion('{"a":1}'));
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x10]);
    const schema = { type: 'object' };
    await provider.generate(
      chat(server.url, {
        jsonSchema: schema,
        document: {
          filename: 'resume.pdf',
          mediaType: 'application/pdf',
          base64Data: pdf.toString('base64'),
          pageCount: 3,
          sourceTextTokens: 999,
        },
      }),
    );
    const body = server.requests[0]?.json() ?? {};
    expect(body.response_format).toMatchObject({
      json_schema: { schema, strict: false },
    });
    expect(body.messages[0]).toEqual({
      role: 'system',
      content: 'Return JSON.',
    });
    const [textPart, filePart] = body.messages[1].content;
    expect(textPart).toEqual({ type: 'text', text: 'CV text' });
    expect(filePart.type).toBe('file');
    expect(filePart.file.filename).toBe('resume.pdf');
    const prefix = 'data:application/pdf;base64,';
    expect(filePart.file.file_data.startsWith(prefix)).toBe(true);
    expect(
      Buffer.from(filePart.file.file_data.slice(prefix.length), 'base64'),
    ).toEqual(pdf);
    // Budget hints never reach the wire.
    expect(JSON.stringify(body)).not.toContain('sourceTextTokens');
  });

  it('rejects a PDF without a user message before any HTTP call and keeps 400 as rejected', async () => {
    const server = await serve(() => ({ status: 400, body: 'nope' }));
    const document = {
      filename: 'resume.pdf' as const,
      mediaType: 'application/pdf' as const,
      base64Data: 'JVBERg==',
      pageCount: 1,
      sourceTextTokens: 1,
    };
    const none = await rejection(
      provider.generate(
        chat(server.url, {
          document,
          messages: [{ role: 'system', content: 'Return JSON.' }],
        }),
      ),
    );
    expect(none.code).toBe('AI_INVALID_REQUEST');
    expect(server.requests).toHaveLength(0);
    const rejected = await rejection(
      provider.generate(chat(server.url, { document })),
    );
    expect(rejected.code).toBe('AI_REQUEST_REJECTED');
    expect(server.requests).toHaveLength(1);
  });

  it('keeps a smaller request cap and omits reasoning_effort for auto', async () => {
    const server = await serve(() => completion('{}'));
    await provider.generate(
      chat(server.url, { maxNewTokens: 256 }, { reasoningEffort: 'auto' }),
    );
    const body = server.requests[0]?.json();
    expect(body?.max_tokens).toBe(256);
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('uses json_object only when a message mentions JSON and none when off', async () => {
    const server = await serve(() => completion('{}'));
    await provider.generate(
      chat(server.url, { structuredOutput: 'json_object' }),
    );
    await provider.generate(
      chat(server.url, {
        structuredOutput: 'json_object',
        messages: [{ role: 'user', content: 'plain' }],
      }),
    );
    await provider.generate(chat(server.url, { structuredOutput: 'off' }));
    expect(server.requests[0]?.json().response_format).toEqual({
      type: 'json_object',
    });
    expect(server.requests[1]?.json()).not.toHaveProperty('response_format');
    expect(server.requests[2]?.json()).not.toHaveProperty('response_format');
  });

  it('never forwards a local assistant prefix', async () => {
    const server = await serve(() => completion('{}'));
    await provider.generate(chat(server.url));
    const messages = server.requests[0]?.json().messages as Array<{
      role: string;
    }>;
    expect(messages.map((message) => message.role)).toEqual(['system', 'user']);
  });

  it('maps finish reasons: length and unknown are surfaced, never completed', async () => {
    const server = await serve((request) =>
      request.headers['x-request-id'] === 'length'
        ? completion('{"a"', 'length')
        : completion('{}', 'content_filter'),
    );
    expect(
      (await provider.generate(chat(server.url, { requestId: 'length' })))
        .finishReason,
    ).toBe('length');
    expect(
      (await provider.generate(chat(server.url, { requestId: 'other' })))
        .finishReason,
    ).toBe('unknown');
  });

  it('rejects refusals, missing content and malformed envelopes', async () => {
    const replies = [
      completion(null, 'stop', { refusal: 'I cannot help' }),
      completion(null),
      { json: { choices: [] } },
      { body: 'not json' },
      { json: [1, 2] },
    ];
    let index = 0;
    const server = await serve(() => replies[index++] as never);
    for (let i = 0; i < replies.length; i++) {
      const error = await rejection(provider.generate(chat(server.url)));
      expect(error.code).toBe('AI_INVALID_RESPONSE');
    }
  });

  it('maps HTTP statuses without leaking vendor bodies or credentials', async () => {
    const leak = 'SECRET-RESUME-TEXT sk-test-secret';
    const statuses = [500, 503, 429, 401, 404, 400];
    let index = 0;
    const server = await serve(() => ({
      status: statuses[index++],
      body: leak,
    }));
    const codes: string[] = [];
    for (let i = 0; i < statuses.length; i++) {
      const error = await rejection(provider.generate(chat(server.url)));
      codes.push(error.code);
      expect(JSON.stringify([error.message, error.statusCode])).not.toContain(
        'SECRET',
      );
      expect(error.message).not.toContain('sk-test');
      expect(error.message).not.toContain('127.0.0.1');
    }
    expect(codes).toEqual([
      'AI_UNAVAILABLE',
      'AI_UNAVAILABLE',
      'AI_UNAVAILABLE',
      'LLM_CONFIG_INVALID',
      'LLM_CONFIG_INVALID',
      'AI_REQUEST_REJECTED',
    ]);
  });

  it('times out as AI_TIMEOUT and maps connection failure to AI_UNAVAILABLE', async () => {
    const slow = await serve(() => ({ ...completion('{}'), delayMs: 400 }));
    const timeout = await rejection(
      provider.generate(chat(slow.url, { timeoutMs: 50 })),
    );
    expect(timeout.code).toBe('AI_TIMEOUT');

    const closed = await FakeHttpServer.start(() => ({}));
    const url = closed.url;
    await closed.close();
    const down = await rejection(provider.generate(chat(url)));
    expect(down.code).toBe('AI_UNAVAILABLE');
  });

  it('refuses redirects and never follows them', async () => {
    const target = await serve(() => completion('{}'));
    const redirecting = await serve(() => ({
      status: 302,
      headers: { location: `${target.url}/v1/chat/completions` },
    }));
    const error = await rejection(provider.generate(chat(redirecting.url)));
    expect(error.code).toBe('AI_UNAVAILABLE');
    expect(target.requests).toHaveLength(0);
  });

  it('counts the response body and rejects oversized JSON, with or without Content-Length', async () => {
    const big = Buffer.alloc(9 * 1024 * 1024, 0x20);
    const declared = await serve(() => ({ body: big }));
    expect((await rejection(provider.generate(chat(declared.url)))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
    const chunked = await serve(() => ({
      chunks: Array.from({ length: 9 }, () => Buffer.alloc(1024 * 1024, 0x20)),
    }));
    expect((await rejection(provider.generate(chat(chunked.url)))).code).toBe(
      'AI_INVALID_RESPONSE',
    );
  });

  it('rejects unusable base URLs and a missing model as config errors', async () => {
    for (const baseUrl of [
      'ftp://x/v1',
      'https://user:pw@x/v1',
      'https://x/v1?key=1',
      'not a url',
      undefined,
    ]) {
      const error = await rejection(
        provider.generate(chat('http://unused', {}, { baseUrl })),
      );
      expect(error.code).toBe('LLM_CONFIG_INVALID');
    }
    const noModel = await rejection(
      provider.generate(chat('http://unused', {}, { model: undefined })),
    );
    expect(noModel.code).toBe('LLM_CONFIG_INVALID');
  });
});

describe('OpenAiCompatibleProvider.transcribeImage', () => {
  const provider = new OpenAiCompatibleProvider();
  const png = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
  ]);

  it('sends the lossless PNG as a data URL with a capped token budget', async () => {
    const server = await serve(() =>
      completion('{"text":"  Xin chào  ","uncertain":false}'),
    );
    const result = await provider.transcribeImage({
      endpoint: endpoint(server.url, { maxTokens: 777 }),
      png,
      timeoutMs: 2000,
    });
    expect(result).toEqual({ text: 'Xin chào', uncertain: false });
    const body = server.requests[0]?.json() as {
      max_tokens: number;
      temperature: number;
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.max_tokens).toBe(777);
    expect(body.temperature).toBe(0);
    const user = body.messages[1]?.content as Array<{
      type: string;
      image_url: { url: string };
    }>;
    expect(user[0]?.type).toBe('image_url');
    const url = user[0]?.image_url.url ?? '';
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(Buffer.from(url.split(',')[1] ?? '', 'base64')).toEqual(
      Buffer.from(png),
    );
  });

  it('treats an explicit blank page as valid but rejects incomplete or malformed output', async () => {
    const replies = [
      completion('{"text":"","uncertain":false}'),
      completion('{"text":"partial', 'length'),
      completion('{"text":"x","uncertain":false,"extra":1}'),
      completion('{"text":"a","text":"b","uncertain":false}'),
      completion('{"text":"x"}'),
      completion('```json\n{"text":"x","uncertain":false}\n```'),
    ];
    let index = 0;
    const server = await serve(() => replies[index++] as never);
    const run = () =>
      provider.transcribeImage({
        endpoint: endpoint(server.url),
        png,
        timeoutMs: 2000,
      });
    await expect(run()).resolves.toEqual({ text: '', uncertain: false });
    for (let i = 1; i < replies.length; i++)
      expect((await rejection(run())).code).toBe('AI_INVALID_RESPONSE');
  });
});

describe('OpenAiCompatibleProvider.embed', () => {
  const provider = new OpenAiCompatibleProvider();
  const base = { key: 'k', model: 'emb', normalize: false, timeoutMs: 2000 };

  function embeddingReply(items: Array<[number, number[]]>) {
    return {
      json: {
        data: items.map(([index, embedding]) => ({ index, embedding })),
      },
    };
  }

  it('batches, reorders by index and normalises when requested', async () => {
    const server = await serve((request) => {
      const input = request.json().input as string[];
      return embeddingReply(
        input.map((_, i) => [i, [3, 4]] as [number, number[]]).reverse(),
      );
    });
    const vectors = await provider.embed({
      ...base,
      baseUrl: `${server.url}/v1`,
      texts: ['a', 'b', 'c'],
      batchSize: 2,
      outputDimension: 2,
      normalize: true,
    });
    expect(vectors).toEqual([
      [0.6, 0.8],
      [0.6, 0.8],
      [0.6, 0.8],
    ]);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[0]?.url).toBe('/v1/embeddings');
    expect(server.requests[0]?.json()).toMatchObject({
      model: 'emb',
      input: ['a', 'b'],
      encoding_format: 'float',
    });
    expect(server.requests[0]?.headers.authorization).toBe('Bearer k');
  });

  it('keeps the response order by index, not by position', async () => {
    const server = await serve(() =>
      embeddingReply([
        [1, [0, 1]],
        [0, [1, 0]],
      ]),
    );
    const vectors = await provider.embed({
      ...base,
      baseUrl: server.url,
      texts: ['a', 'b'],
      batchSize: 8,
      outputDimension: 2,
    });
    expect(vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  it('rejects wrong count, duplicate/gapped indexes, dimension and non-finite values', async () => {
    const bad = [
      embeddingReply([[0, [1, 0]]]),
      embeddingReply([
        [0, [1, 0]],
        [0, [1, 0]],
      ]),
      embeddingReply([
        [0, [1, 0]],
        [2, [1, 0]],
      ]),
      embeddingReply([
        [0, [1, 0, 0]],
        [1, [1, 0, 0]],
      ]),
      {
        json: {
          data: [
            { index: 0, embedding: [1, null] },
            { index: 1, embedding: [1, 0] },
          ],
        },
      },
    ];
    let index = 0;
    const server = await serve(() => bad[index++] as never);
    for (let i = 0; i < bad.length; i++) {
      const error = await rejection(
        provider.embed({
          ...base,
          baseUrl: server.url,
          texts: ['a', 'b'],
          batchSize: 8,
          outputDimension: 2,
        }),
      );
      expect(error.code).toBe('AI_INVALID_RESPONSE');
    }
  });
});
