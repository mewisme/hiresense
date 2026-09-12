import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { runWithRequestId } from '../../common/request-context';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';

function createService(timeoutMs = 1000) {
  const config = {
    getOrThrow: jest.fn((key: string) =>
      key === 'ai.baseUrl' ? 'http://ai:8000/' : timeoutMs,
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

  it('reuses the JSON transport and sends a request id', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ skills: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.extractResumeSkills({ text: 'hello', skills: [], aliases: [] }),
    ).resolves.toEqual({ skills: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://ai:8000/v1/resume/extract-skills');
    expect(new Headers(init?.headers).get('x-request-id')).toBeTruthy();
    expect(new Headers(init?.headers).get('content-type')).toBe(
      'application/json',
    );
    fetchMock.mockRestore();
  });

  it('propagates request context when metadata is omitted', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ skills: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await runWithRequestId('req-context', () =>
      service.extractResumeSkills({ text: 'hello', skills: [], aliases: [] }),
    );
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).get('x-request-id')).toBe('req-context');
    fetchMock.mockRestore();
  });

  it('propagates a provided request id', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ skills: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await service.extractResumeSkills(
      { text: 'hello', skills: [], aliases: [] },
      { requestId: 'req-123' },
    );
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

    await expect(
      service.extractResumeEducations({ text: 'x' }),
    ).rejects.toMatchObject<Partial<AiClientError>>({
      code: 'INVALID_PDF',
      message: 'Invalid PDF',
      statusCode: 422,
    });
    fetchMock.mockRestore();
  });

  it('uses the shared transport for multipart resume extraction', async () => {
    const payload = { text: 'CV', pageCount: 1, textLength: 2, warnings: [] };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.extractResumeText({
        file: Buffer.from('pdf'),
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      }),
    ).resolves.toEqual(payload);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.body).toBeInstanceOf(FormData);
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
    fetchMock.mockRestore();
  });

  it('validates the resume intelligence v2 response', async () => {
    const payload = {
      version: '2',
      detectedLanguage: 'en',
      sections: [
        {
          code: 'experience',
          title: 'EXPERIENCE',
          text: 'Developer',
          evidence: [{ text: 'Developer', start: 11, end: 20, page: null }],
        },
      ],
      skills: [],
      experiences: [],
      educations: [],
      experienceSummary: { summedMonths: 0, uniqueMonths: 0 },
      warnings: [],
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.extractResumeIntelligence({
        text: 'Developer',
        referenceDate: '2026-08-18',
        skills: [],
        aliases: [],
      }),
    ).resolves.toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://ai:8000/v2/resume/intelligence',
    );
    fetchMock.mockRestore();
  });

  it('validates the job intelligence response through the shared transport', async () => {
    const payload = {
      version: '1',
      detectedLanguage: 'en',
      skills: [
        {
          skillId: 'typescript',
          matchedText: 'TypeScript',
          priority: 'REQUIRED',
          evidence: {
            sourceField: 'REQUIREMENTS',
            text: 'Must have TypeScript',
          },
          confidence: 1,
        },
      ],
      experience: {
        minMonths: 24,
        maxMonths: null,
        priority: 'REQUIRED',
        evidence: {
          sourceField: 'DESCRIPTION',
          text: '2+ years of experience',
        },
        confidence: 0.95,
      },
      education: {
        minimumDegree: 'BACHELOR',
        rawDegree: "Bachelor's degree",
        priority: 'REQUIRED',
        evidence: { sourceField: 'DESCRIPTION', text: "Bachelor's degree" },
        confidence: 0.95,
      },
      textRequirements: [
        {
          kind: 'RESPONSIBILITY',
          text: 'Build backend APIs',
          priority: 'UNSPECIFIED',
          evidence: {
            sourceField: 'RESPONSIBILITIES',
            text: 'Build backend APIs',
          },
          confidence: 0.9,
        },
      ],
      warnings: [],
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.extractJobIntelligence({
        title: 'Backend Engineer',
        description: 'Must have TypeScript and 2+ years of experience.',
        requirements: 'Must have TypeScript.',
        skills: [
          {
            id: 'typescript',
            name: 'TypeScript',
            normalizedName: 'typescript',
          },
        ],
        aliases: [],
      }),
    ).resolves.toEqual(payload);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://ai:8000/v2/job/intelligence');
    expect(new Headers(init?.headers).get('content-type')).toBe(
      'application/json',
    );
    expect(new Headers(init?.headers).get('x-request-id')).toBeTruthy();
    fetchMock.mockRestore();
  });

  it('rejects invalid job intelligence responses', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          version: '1',
          detectedLanguage: 'en',
          skills: [],
          experience: { minMonths: 36, maxMonths: 24 },
          education: null,
          textRequirements: [],
          warnings: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const service = createService();

    await expect(
      service.extractJobIntelligence({
        title: 'Backend Engineer',
        description: '3 years preferred.',
        skills: [],
        aliases: [],
      }),
    ).rejects.toMatchObject<Partial<AiClientError>>({
      code: 'AI_INVALID_RESPONSE',
      message: 'AI service returned an invalid job intelligence response',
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

  it('validates semantic matching evidence, thresholds and model identity', async () => {
    const evidenceText = 'Phân tích báo cáo tài chính';
    const payload = {
      profile: {
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'revision-123',
        device: 'cpu',
        dtype: 'float32',
        outputDimension: 1024,
        maxLength: 8192,
        normalized: true,
        configHash: 'c'.repeat(64),
      },
      thresholds: { matched: 0.7, partial: 0.6 },
      results: [
        {
          requirementId: 'financial-analysis',
          requirementInputHash: createHash('sha256')
            .update('Financial analysis', 'utf8')
            .digest('hex'),
          status: 'MATCHED',
          similarity: 0.91,
          normalizedScore: 91,
          evidence: {
            id: 'experience-1',
            text: evidenceText,
            kind: 'EXPERIENCE',
            inputHash: createHash('sha256')
              .update(evidenceText, 'utf8')
              .digest('hex'),
          },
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

    await expect(
      service.semanticMatch({
        requirements: [
          {
            id: 'financial-analysis',
            text: 'Financial analysis',
            kind: 'SKILL',
          },
        ],
        evidence: [
          { id: 'experience-1', text: evidenceText, kind: 'EXPERIENCE' },
        ],
        matchedThreshold: 0.7,
        partialThreshold: 0.6,
      }),
    ).resolves.toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://ai:8000/v2/matching/semantic',
    );
    fetchMock.mockRestore();
  });

  it('rejects semantic matching evidence that is not from the request', async () => {
    const payload = {
      profile: {
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'revision-123',
        device: 'cpu',
        dtype: 'float32',
        outputDimension: 1024,
        maxLength: 8192,
        normalized: true,
        configHash: 'd'.repeat(64),
      },
      thresholds: { matched: 0.7, partial: 0.6 },
      results: [
        {
          requirementId: 'python',
          requirementInputHash: createHash('sha256')
            .update('Python', 'utf8')
            .digest('hex'),
          status: 'MATCHED',
          similarity: 0.99,
          normalizedScore: 99,
          evidence: {
            id: 'invented',
            text: 'invented evidence',
            kind: 'SKILL',
            inputHash: 'e'.repeat(64),
          },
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

    await expect(
      service.semanticMatch({
        requirements: [{ id: 'python', text: 'Python', kind: 'SKILL' }],
        evidence: [{ id: 'resume-python', text: 'Python', kind: 'SKILL' }],
        matchedThreshold: 0.7,
        partialThreshold: 0.6,
      }),
    ).rejects.toMatchObject<Partial<AiClientError>>({
      code: 'AI_INVALID_RESPONSE',
    });
    fetchMock.mockRestore();
  });
});
