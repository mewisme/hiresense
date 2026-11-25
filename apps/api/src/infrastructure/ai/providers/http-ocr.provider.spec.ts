import { afterEach, describe, expect, it } from '@jest/globals';
import { AiClientError } from '../ai-client.error';
import { FakeHttpServer, type FakeHandler } from '../testing/fake-http-server';
import { HttpOcrProvider } from './http-ocr.provider';

const servers: FakeHttpServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function serve(handler: FakeHandler): Promise<FakeHttpServer> {
  const server = await FakeHttpServer.start(handler);
  servers.push(server);
  return server;
}

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7,
]);
const provider = new HttpOcrProvider();

async function rejection(promise: Promise<unknown>): Promise<AiClientError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiClientError);
    return error as AiClientError;
  }
  throw new Error('expected rejection');
}

describe('HttpOcrProvider', () => {
  it('posts the PNG (not JPEG) as multipart `file` and returns trimmed text', async () => {
    const server = await serve(() => ({
      json: { text: ' line one\nline two ' },
    }));
    const text = await provider.transcribe({
      url: `${server.url}/ocr`,
      png,
      timeoutMs: 2000,
      requestId: 'req-9',
    });
    expect(text).toBe('line one\nline two');
    const [request] = server.requests;
    expect(request?.url).toBe('/ocr');
    expect(request?.headers['x-request-id']).toBe('req-9');
    const form = await new Response(new Uint8Array(request?.body ?? []), {
      headers: { 'content-type': request?.headers['content-type'] ?? '' },
    }).formData();
    const file = form.get('file') as File;
    expect(file.type).toBe('image/png');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(Buffer.from(png));
  });

  it('accepts an empty transcription and rejects invalid shapes', async () => {
    const replies = [
      { json: { text: '' } },
      { json: { text: 5 } },
      { json: {} },
      { body: 'plain' },
    ];
    let index = 0;
    const server = await serve(() => replies[index++] as never);
    const run = () =>
      provider.transcribe({ url: server.url, png, timeoutMs: 2000 });
    await expect(run()).resolves.toBe('');
    for (let i = 1; i < replies.length; i++)
      expect((await rejection(run())).code).toBe('AI_INVALID_RESPONSE');
  });

  it('maps upstream failures and timeouts', async () => {
    const down = await serve(() => ({ status: 502, body: 'private text' }));
    const error = await rejection(
      provider.transcribe({ url: down.url, png, timeoutMs: 2000 }),
    );
    expect(error.code).toBe('AI_UNAVAILABLE');
    expect(error.message).not.toContain('private');
    const slow = await serve(() => ({ json: { text: 'x' }, delayMs: 300 }));
    expect(
      (
        await rejection(
          provider.transcribe({ url: slow.url, png, timeoutMs: 40 }),
        )
      ).code,
    ).toBe('AI_TIMEOUT');
  });
});
