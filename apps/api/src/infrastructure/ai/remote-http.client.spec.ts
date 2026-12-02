import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AiClientError } from './ai-client.error';
import { fetchBounded } from './remote-http.client';

afterEach(() => jest.restoreAllMocks());

describe('fetchBounded caller abort', () => {
  it('cancels an in-flight request and reports AI_ABORTED, not a timeout', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    const controller = new AbortController();
    const pending = fetchBounded({
      url: 'http://localhost/x',
      timeoutMs: 60_000,
      maxBytes: 1024,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      constructor: AiClientError,
      code: 'AI_ABORTED',
    });
  });
});
