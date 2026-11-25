import { afterEach, describe, expect, it } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { AiClientError } from '../ai-client.error';
import { FakeHttpServer, type FakeHandler } from '../testing/fake-http-server';
import {
  anthropicEffort,
  AnthropicProvider,
  sanitizeAnthropicSchema,
} from './anthropic.provider';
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

const provider = new AnthropicProvider({
  getOrThrow: () => '2026-10-21',
} as unknown as ConfigService);

function message(
  content: Array<Record<string, unknown>>,
  stopReason: string | null = 'end_turn',
) {
  return {
    json: {
      content,
      stop_reason: stopReason,
      usage: { output_tokens: 11 },
    },
  };
}

function endpoint(
  base: string,
  overrides: Partial<RemoteChatEndpoint> = {},
): RemoteChatEndpoint {
  return {
    baseUrl: base,
    key: 'ak-test-secret',
    model: 'claude-test',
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
      { role: 'system', content: 'System A' },
      { role: 'system', content: 'System B' },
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

describe('AnthropicProvider.generate', () => {
  it('sends x-api-key + version (no Bearer), splits system and omits temperature under effort', async () => {
    const server = await serve(() =>
      message([{ type: 'text', text: '{"a":1}' }]),
    );
    const schema = {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: { type: 'string', maxLength: 5 },
        },
      },
      required: ['items'],
      additionalProperties: false,
    };
    const result = await provider.generate(
      chat(server.url, { jsonSchema: schema, maxNewTokens: 99999 }),
    );
    expect(result).toEqual({
      text: '{"a":1}',
      tokensGenerated: 11,
      finishReason: 'stop',
    });
    const [request] = server.requests;
    expect(request?.url).toBe('/v1/messages');
    expect(request?.headers['x-api-key']).toBe('ak-test-secret');
    expect(request?.headers['anthropic-version']).toBe('2026-10-21');
    expect(request?.headers.authorization).toBeUndefined();
    const body = request?.json() ?? {};
    expect(body).toMatchObject({
      model: 'claude-test',
      system: 'System A\n\nSystem B',
      max_tokens: 4096,
      messages: [{ role: 'user', content: 'CV text' }],
      output_config: {
        effort: 'max',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { type: 'string' } },
            },
            required: ['items'],
            additionalProperties: false,
          },
        },
      },
    });
    // Adaptive thinking owns sampling.
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
  });

  it('appends a base64 PDF document block to the last user message only', async () => {
    const server = await serve(() =>
      message([{ type: 'text', text: '{"a":1}' }]),
    );
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x10]);
    await provider.generate(
      chat(server.url, {
        document: {
          filename: 'resume.pdf',
          mediaType: 'application/pdf',
          base64Data: pdf.toString('base64'),
          pageCount: 2,
          sourceTextTokens: 500,
        },
      }),
    );
    const body = server.requests[0]?.json() ?? {};
    expect(body.system).toBe('System A\n\nSystem B');
    expect(body.messages).toHaveLength(1);
    const [textBlock, documentBlock] = body.messages[0].content;
    expect(textBlock).toEqual({ type: 'text', text: 'CV text' });
    expect(documentBlock.type).toBe('document');
    expect(documentBlock.source.media_type).toBe('application/pdf');
    expect(Buffer.from(documentBlock.source.data, 'base64')).toEqual(pdf);
    expect(body.output_config.effort).toBe('max');
    expect(JSON.stringify(body)).not.toContain('sourceTextTokens');
  });

  it('maps effort controls: none → thinking disabled + temperature, auto → temperature only', async () => {
    const server = await serve(() => message([{ type: 'text', text: '{}' }]));
    await provider.generate(chat(server.url, {}, { reasoningEffort: 'none' }));
    await provider.generate(chat(server.url, {}, { reasoningEffort: 'auto' }));
    await provider.generate(
      chat(server.url, {}, { reasoningEffort: 'minimal' }),
    );
    const [none, auto, minimal] = server.requests.map((r) => r.json());
    expect(none).toMatchObject({
      thinking: { type: 'disabled' },
      temperature: 0.1,
    });
    expect(none).not.toHaveProperty('output_config');
    expect(auto).toMatchObject({ temperature: 0.1 });
    expect(auto).not.toHaveProperty('thinking');
    expect(auto).not.toHaveProperty('output_config');
    expect(minimal).toMatchObject({ output_config: { effort: 'low' } });
    expect(minimal).not.toHaveProperty('temperature');
    expect(anthropicEffort('xhigh')).toEqual({
      mode: 'effort',
      value: 'xhigh',
    });
  });

  it('never doubles the version path for root, /v1 and /v1/messages bases', async () => {
    const server = await serve(() => message([{ type: 'text', text: '{}' }]));
    for (const suffix of ['', '/', '/v1', '/v1/', '/v1/messages']) {
      await provider.generate(chat(`${server.url}${suffix}`));
    }
    expect(server.requests.map((request) => request.url)).toEqual(
      Array.from({ length: 5 }, () => '/v1/messages'),
    );
  });

  it('skips thinking blocks, joins text blocks and maps stop reasons', async () => {
    const replies = [
      message([
        { type: 'thinking', thinking: 'secret chain' },
        { type: 'text', text: '{"a":' },
        { type: 'text', text: '1}' },
      ]),
      message([{ type: 'text', text: '{' }], 'max_tokens'),
      message([{ type: 'text', text: '{' }], 'stop_sequence'),
      message([{ type: 'text', text: '{' }], 'pause_turn'),
    ];
    let index = 0;
    const server = await serve(() => replies[index++] as never);
    const results = [];
    for (let i = 0; i < replies.length; i++)
      results.push(await provider.generate(chat(server.url)));
    expect(results[0]).toMatchObject({ text: '{"a":1}', finishReason: 'stop' });
    expect(results.map((r) => r.finishReason)).toEqual([
      'stop',
      'length',
      'length',
      'unknown',
    ]);
  });

  it('rejects refusals, missing text and malformed responses', async () => {
    const replies = [
      message([{ type: 'text', text: 'no' }], 'refusal'),
      message([{ type: 'thinking', thinking: 'only thoughts' }]),
      { json: { content: 'nope' } },
      { body: '{not json' },
    ];
    let index = 0;
    const server = await serve(() => replies[index++] as never);
    for (let i = 0; i < replies.length; i++)
      expect((await rejection(provider.generate(chat(server.url)))).code).toBe(
        'AI_INVALID_RESPONSE',
      );
  });

  it('maps statuses without echoing vendor bodies', async () => {
    const statuses = [529, 429, 401];
    let index = 0;
    const server = await serve(() => ({
      status: statuses[index++],
      body: 'VENDOR-ECHO resume text',
    }));
    const codes: string[] = [];
    for (let i = 0; i < statuses.length; i++) {
      const error = await rejection(provider.generate(chat(server.url)));
      codes.push(error.code);
      expect(error.message).not.toContain('VENDOR-ECHO');
    }
    expect(codes).toEqual([
      'AI_UNAVAILABLE',
      'AI_UNAVAILABLE',
      'LLM_CONFIG_INVALID',
    ]);
  });

  it('times out as AI_TIMEOUT', async () => {
    const server = await serve(() => ({
      ...message([{ type: 'text', text: '{}' }]),
      delayMs: 300,
    }));
    expect(
      (await rejection(provider.generate(chat(server.url, { timeoutMs: 40 }))))
        .code,
    ).toBe('AI_TIMEOUT');
  });
});

describe('AnthropicProvider.transcribeImage', () => {
  const png = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9,
  ]);

  it('sends a base64 image block with a constrained transcription schema', async () => {
    const server = await serve(() =>
      message([{ type: 'text', text: '{"text":"Hello","uncertain":true}' }]),
    );
    const result = await provider.transcribeImage({
      endpoint: endpoint(server.url, { maxTokens: 321 }),
      png,
      timeoutMs: 2000,
    });
    expect(result).toEqual({ text: 'Hello', uncertain: true });
    const body = server.requests[0]?.json() as {
      max_tokens: number;
      system: string;
      messages: Array<{ content: Array<Record<string, any>> }>;
      output_config: { format: { schema: Record<string, unknown> } };
    };
    expect(body.max_tokens).toBe(321);
    expect(body.system).toContain('document transcription engine');
    const image = body.messages[0]?.content[0] as {
      type: string;
      source: { type: string; media_type: string; data: string };
    };
    expect(image.type).toBe('image');
    expect(image.source.media_type).toBe('image/png');
    expect(Buffer.from(image.source.data, 'base64')).toEqual(Buffer.from(png));
    expect(body.output_config.format.schema).toMatchObject({
      required: ['text', 'uncertain'],
      additionalProperties: false,
    });
  });

  it('fails an incomplete (max_tokens) or malformed transcription; blank is valid', async () => {
    const replies = [
      message([{ type: 'text', text: '{"text":"","uncertain":false}' }]),
      message([{ type: 'text', text: '{"text":"par' }], 'max_tokens'),
      message([{ type: 'text', text: '{"text":1,"uncertain":false}' }]),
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
    expect((await rejection(run())).code).toBe('AI_INVALID_RESPONSE');
    expect((await rejection(run())).code).toBe('AI_INVALID_RESPONSE');
  });
});

describe('sanitizeAnthropicSchema', () => {
  it('strips uncompilable constraints and unsupported formats but keeps structure', () => {
    const result = sanitizeAnthropicSchema({
      type: 'object',
      properties: {
        n: { type: 'integer', minimum: 0, maximum: 5, multipleOf: 1 },
        s: {
          type: 'string',
          pattern: '^a',
          minLength: 1,
          format: 'uri-reference',
        },
        d: { type: 'string', format: 'date' },
        l: {
          type: 'array',
          uniqueItems: true,
          minItems: 1,
          items: { enum: ['x'] },
        },
      },
      required: ['n'],
      additionalProperties: false,
    });
    expect(result).toEqual({
      type: 'object',
      properties: {
        n: { type: 'integer' },
        s: { type: 'string' },
        d: { type: 'string', format: 'date' },
        l: { type: 'array', items: { enum: ['x'] } },
      },
      required: ['n'],
      additionalProperties: false,
    });
  });
});
