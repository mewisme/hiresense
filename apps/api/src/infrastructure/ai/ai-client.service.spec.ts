import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';

function createService() {
  const config = {
    getOrThrow: jest.fn((key: string) =>
      key === 'ai.baseUrl' ? 'http://ai:8000/' : 1000,
    ),
  } as unknown as ConfigService;
  return new AiClientService(config);
}

describe('AiClientService', () => {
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
});
