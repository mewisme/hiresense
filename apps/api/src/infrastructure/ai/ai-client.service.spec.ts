import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { runWithRequestId } from '../../common/request-context';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';

function createService(timeoutMs = 1000, recommendationTimeoutMs?: number) {
  const config = {
    getOrThrow: jest.fn((key: string) =>
      key === 'ai.baseUrl' ? 'http://ai:8000/' : timeoutMs,
    ),
    get: jest.fn((key: string) =>
      key === 'ai.recommendationTimeoutMs'
        ? recommendationTimeoutMs
        : undefined,
    ),
  } as unknown as ConfigService;
  return new AiClientService(config);
}

describe('AiClientService', () => {
  it('checks AI readiness through the shared timeout transport', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ready' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(service.checkReady()).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://ai:8000/ready');
    fetchMock.mockRestore();
  });
  it('sends Authorization Bearer header when serviceApiKey is configured', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ready' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const config = {
      getOrThrow: jest.fn((key: string) =>
        key === 'ai.baseUrl' ? 'http://ai:8000/' : 1000,
      ),
      get: jest.fn((key: string) =>
        key === 'ai.serviceApiKey'
          ? 'my-test-api-key-value-long-enough'
          : undefined,
      ),
    } as unknown as ConfigService;
    const service = new AiClientService(config);

    await service.checkReady();
    const headers = fetchMock.mock.calls[0]?.[1]?.headers;
    expect(new Headers(headers).get('authorization')).toBe(
      'Bearer my-test-api-key-value-long-enough',
    );
    fetchMock.mockRestore();
  });

  it('discovers local limits from the AI service, caches them and rejects invalid payloads', async () => {
    const limits = {
      llm: { maxNewTokens: 1536, temperature: 0.1, timeoutMs: 25_000 },
      ocr: { timeoutMs: 35_000 },
    };
    const respond = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(respond(limits));
    const service = createService();

    await expect(service.getLocalLimits()).resolves.toEqual(limits);
    await expect(service.getLocalLimits()).resolves.toEqual(limits);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://ai:8000/v2/limits');

    fetchMock.mockResolvedValueOnce(
      respond({ ...limits, llm: { ...limits.llm, maxNewTokens: 0 } }),
    );
    await expect(createService().getLocalLimits()).rejects.toMatchObject({
      code: 'AI_INVALID_RESPONSE',
    });
    fetchMock.mockRestore();
  });

  it('maps an AI readiness timeout to a stable error', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const service = createService(5);

    await expect(service.checkReady()).rejects.toMatchObject<
      Partial<AiClientError>
    >({
      code: 'AI_TIMEOUT',
      message: 'AI service request timed out after 5ms',
    });
    fetchMock.mockRestore();
  });

  it('maps an unreachable AI service to a stable unavailable error', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('connection refused'));
    const service = createService();

    await expect(service.checkReady()).rejects.toMatchObject<
      Partial<AiClientError>
    >({ code: 'AI_UNAVAILABLE', message: 'connection refused' });
    fetchMock.mockRestore();
  });

  it('reuses the shared transport and sends a request id', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ready' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(service.checkReady()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://ai:8000/ready');
    expect(new Headers(init?.headers).get('x-request-id')).toBeTruthy();
    fetchMock.mockRestore();
  });

  it('propagates request context when metadata is omitted', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ready' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await runWithRequestId('req-context', () => service.checkReady());
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).get('x-request-id')).toBe('req-context');
    fetchMock.mockRestore();
  });

  it('propagates a provided request id', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ready' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await service.checkReady({ requestId: 'req-123' });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).get('x-request-id')).toBe('req-123');
    fetchMock.mockRestore();
  });

  it('maps structured upstream errors', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: { code: 'INVALID_PDF', message: 'Invalid PDF' },
        }),
        {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    const service = createService();

    await expect(service.checkReady()).rejects.toMatchObject<
      Partial<AiClientError>
    >({
      code: 'INVALID_PDF',
      message: 'Invalid PDF',
      statusCode: 422,
    });
    fetchMock.mockRestore();
  });

  it('validates embedding identity, hashes and dimensions', async () => {
    const text = 'Kế toán tổng hợp';
    const inputHash = createHash('sha256').update(text, 'utf8').digest('hex');
    const payload = {
      profile: {
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'revision-123',
        device: 'cpu',
        dtype: 'float32',
        outputDimension: 3,
        maxLength: 1024,
        normalized: true,
        configHash: 'a'.repeat(64),
      },
      task: 'retrieval_document',
      embeddings: [{ inputHash, vector: [0.1, 0.2, 0.3] }],
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.embed({ texts: [text], task: 'retrieval_document' }),
    ).resolves.toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://ai:8000/v2/embeddings');
    fetchMock.mockRestore();
  });

  it('loads the embedding profile identity without running inference', async () => {
    const payload = {
      provider: 'sentence-transformers',
      model: 'BAAI/bge-m3',
      revision: 'revision-123',
      device: 'cpu',
      dtype: 'float32',
      outputDimension: 1024,
      maxLength: 8192,
      normalized: true,
      configHash: 'd'.repeat(64),
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(service.getEmbeddingProfile()).resolves.toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://ai:8000/v2/embeddings/profile',
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'GET' });
    fetchMock.mockRestore();
  });

  it('rejects embedding responses with mismatched vector dimensions', async () => {
    const text = 'Backend engineer';
    const payload = {
      profile: {
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'revision-123',
        device: 'cpu',
        dtype: 'float32',
        outputDimension: 3,
        maxLength: 1024,
        normalized: true,
        configHash: 'b'.repeat(64),
      },
      task: 'generic',
      embeddings: [
        {
          inputHash: createHash('sha256').update(text, 'utf8').digest('hex'),
          vector: [0.1, 0.2],
        },
      ],
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(service.embed({ texts: [text] })).rejects.toMatchObject<
      Partial<AiClientError>
    >({
      code: 'AI_INVALID_RESPONSE',
      message: 'AI service returned an invalid embedding response',
    });
    fetchMock.mockRestore();
  });
});
