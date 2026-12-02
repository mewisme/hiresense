import type { PdfImageManifest, PdfOcrResponse } from '@hiresense/types';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { aiConfig } from '../../config/ai.config';
import { AiClientError } from './ai-client.error';
import type { AiClientService } from './ai-client.service';
import { AiInferenceService } from './ai-inference.service';
import { PdfDocumentService } from './pdf-document.service';
import type { PdfNativeText } from './pdf-text-merge.util';
import { AnthropicProvider } from './providers/anthropic.provider';
import { HttpOcrProvider } from './providers/http-ocr.provider';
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

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Distinct lossless "images": PNG signature + a marker the HTTP stubs read back. */
function fakePng(marker: string): Uint8Array {
  return Uint8Array.from([...PNG_HEAD, ...Buffer.from(marker, 'utf8')]);
}
function markerOf(png: Uint8Array): string {
  return Buffer.from(png).subarray(PNG_HEAD.length).toString('utf8');
}

const input = {
  file: Buffer.from('%PDF-1.7 fixture'),
  filename: 'cv.pdf',
  contentType: 'application/pdf',
};

// Page 1: native header (with an emoji) + footer image. Page 2: two images.
const HEADER = 'Nguyễn Văn A 😀';
const nativeMixed: PdfNativeText = {
  text: HEADER,
  pageCount: 2,
  textLength: [...HEADER].length,
  warnings: ['PAGE_2_NO_EXTRACTABLE_TEXT'],
  pages: [{ page: 1, start: 0, end: [...HEADER].length }],
  links: ['https://example.com'],
  hasImages: true,
};
const manifestMixed: PdfImageManifest = {
  images: [
    { page: 1, imageIndex: 0, width: 2401, height: 19, largest: true },
    { page: 2, imageIndex: 0, width: 800, height: 600, largest: true },
    { page: 2, imageIndex: 1, width: 800, height: 400, largest: false },
  ],
};
const IMAGE_MARKERS: Record<string, string> = {
  '1/0': 'footer',
  '2/0': 'experience',
  '2/1': 'education',
};
const TRANSCRIPTIONS: Record<string, string> = {
  footer: 'Footer: Hà Nội',
  experience: 'Kinh nghiệm: 5 năm',
  education: 'Học vấn: Đại học Bách Khoa',
};

function localOcr(overrides: Partial<PdfOcrResponse> = {}): PdfOcrResponse {
  return {
    text: 'Local OCR text',
    provider: 'vision_vlm',
    warnings: [],
    pages: [{ page: 2, text: 'Local OCR text' }],
    ...overrides,
  };
}

interface Options {
  env?: Record<string, string>;
  native?: PdfNativeText;
  manifest?: PdfImageManifest;
  ocrPdfLocal?: () => Promise<PdfOcrResponse>;
  remote?: FakeHandler;
  httpOcr?: FakeHandler;
}

async function setup(options: Options = {}) {
  const remote = await serve(
    options.remote ??
      ((request) => {
        const messages = request.json().messages as Array<{
          content: unknown;
        }>;
        const content = messages[1]?.content as Array<{
          image_url: { url: string };
        }>;
        const png = Buffer.from(
          content[0]?.image_url.url.split(',')[1] ?? '',
          'base64',
        );
        const text = TRANSCRIPTIONS[markerOf(png)] ?? 'unknown';
        return {
          json: {
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({ text, uncertain: false }),
                },
              },
            ],
          },
        };
      }),
  );
  const http = await serve(
    options.httpOcr ?? (() => ({ json: { text: 'HTTP OCR' } })),
  );
  const env: Record<string, string> = {
    BACKEND_AI_OCR_ENABLED: 'true',
    BACKEND_AI_API_BASE_URL: `${remote.url}/v1`,
    BACKEND_AI_API_KEY: 'sk-shared-secret',
    BACKEND_AI_OCR_API_MODEL: 'vision',
    BACKEND_AI_OCR_PROVIDER: 'openai-compatible',
    ...(options.httpOcr
      ? { BACKEND_AI_OCR_HTTP_OCR_URL: `${http.url}/ocr` }
      : {}),
    ...options.env,
  };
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
    getOrThrow: (key: string) =>
      key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)?.[part],
          { ai },
        ),
  } as unknown as ConfigService;
  const client = {
    extractPdfNativeText: jest.fn(async () => options.native ?? nativeMixed),
    getPdfImageManifest: jest.fn(async () => options.manifest ?? manifestMixed),
    getPdfImage: jest.fn(
      async (request: { page: number; imageIndex: number }) =>
        fakePng(IMAGE_MARKERS[`${request.page}/${request.imageIndex}`] ?? 'x'),
    ),
    ocrPdfLocal: jest.fn(async (_request: unknown) =>
      options.ocrPdfLocal ? options.ocrPdfLocal() : localOcr(),
    ),
    getLocalLimits: jest.fn(async () => ({
      llm: { maxNewTokens: 1536, temperature: 0.1, timeoutMs: 25_000 },
      ocr: { timeoutMs: 35_000 },
    })),
  };
  const inference = new AiInferenceService(
    config,
    client as unknown as AiClientService,
    new OpenAiCompatibleProvider(),
    new AnthropicProvider(config),
  );
  const service = new PdfDocumentService(
    config,
    client as unknown as AiClientService,
    inference,
    new HttpOcrProvider(),
  );
  return { service, client, remote, http, inference };
}

function chatReply(content: string, finish = 'stop') {
  return {
    json: { choices: [{ finish_reason: finish, message: { content } }] },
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

describe('PdfDocumentService remote OCR', () => {
  it('transcribes every image from Node, merges with native text and keeps code-point page spans', async () => {
    const { service, client, remote } = await setup();
    const result = await service.extract(input, { requestId: 'r1' });

    expect(remote.requests).toHaveLength(3);
    expect(
      client.getPdfImage.mock.calls.map(([call]) => [
        call.page,
        call.imageIndex,
      ]),
    ).toEqual([
      [1, 0],
      [2, 0],
      [2, 1],
    ]);
    expect(client.ocrPdfLocal).not.toHaveBeenCalled();

    const page1 = `${HEADER}\nFooter: Hà Nội`;
    const page2 = 'Kinh nghiệm: 5 năm\n\nHọc vấn: Đại học Bách Khoa';
    expect(result.text).toBe(`${page1}\n\n${page2}`);
    const p1 = [...page1].length;
    expect(result.pages).toEqual([
      { page: 1, start: 0, end: p1 },
      { page: 2, start: p1 + 2, end: p1 + 2 + [...page2].length },
    ]);
    expect(result.textLength).toBe([...result.text].length);
    // spans index code points, not UTF-16 units
    expect(
      [...result.text]
        .slice(result.pages[1]!.start, result.pages[1]!.end)
        .join(''),
    ).toBe(page2);
    expect(result.pageCount).toBe(2);
    expect(result.links).toEqual(['https://example.com']);
    expect(result.warnings).toEqual([
      'PDF_TEXT_EXTRACTED_VIA_OPENAI-COMPATIBLE',
    ]);
    expect(result.warnings).not.toContain('PAGE_2_NO_EXTRACTABLE_TEXT');
    expect(result.ocrIdentity).toMatchObject({
      provider: 'openai-compatible',
      model: 'vision',
    });
  });

  it('does not duplicate lines native text already has', async () => {
    const { service } = await setup({
      remote: () =>
        chatReply(
          JSON.stringify({ text: `${HEADER}\nExtra line`, uncertain: false }),
        ),
      manifest: {
        images: [
          { page: 1, imageIndex: 0, width: 10, height: 10, largest: true },
        ],
      },
      native: { ...nativeMixed, warnings: [] },
    });
    const result = await service.extract(input);
    expect(result.text).toBe(`${HEADER}\nExtra line`);
  });

  it('accepts a blank image and reports uncertain ones with the image number', async () => {
    let call = 0;
    const replies = [
      '{"text":"","uncertain":false}',
      '{"text":"Kinh nghiệm","uncertain":true}',
      '{"text":"Học vấn","uncertain":false}',
    ];
    const { service } = await setup({
      remote: () => chatReply(replies[call++] as string),
    });
    const result = await service.extract(input);
    expect(result.text).toBe(`${HEADER}\n\nKinh nghiệm\n\nHọc vấn`);
    expect(result.warnings).toEqual([
      'OCR_IMAGE_2_TRANSCRIPTION_UNCERTAIN',
      'PDF_TEXT_EXTRACTED_VIA_OPENAI-COMPATIBLE',
    ]);
    expect(result.pages.map((span) => span.page)).toEqual([1, 2]);
  });

  it('fails the whole document when any image is incomplete, malformed or missing text', async () => {
    for (const bad of [
      () => chatReply('{"text":"partial', 'length'),
      () => chatReply('{"text":"x"}'),
      () => chatReply('{"text":"a","text":"b","uncertain":false}'),
    ]) {
      let call = 0;
      const { service, client } = await setup({
        remote: () =>
          call++ === 1 ? bad() : chatReply('{"text":"ok","uncertain":false}'),
        // explicit fallback-capable config must still not mask invalid output
        env: { BACKEND_AI_OCR_PROVIDER: 'auto' },
      });
      expect((await rejection(service.extract(input))).code).toBe(
        'AI_INVALID_RESPONSE',
      );
      expect(client.ocrPdfLocal).not.toHaveBeenCalled();
    }
  });

  it('explicit remote outage does not fall back', async () => {
    const { service, client, http } = await setup({
      remote: () => ({ status: 503 }),
      env: { BACKEND_AI_OCR_HTTP_OCR_URL: 'http://127.0.0.1:1/ocr' },
    });
    expect((await rejection(service.extract(input))).code).toBe(
      'AI_UNAVAILABLE',
    );
    expect(client.ocrPdfLocal).not.toHaveBeenCalled();
    expect(http.requests).toHaveLength(0);
  });

  it('auto: remote outage → whole-document local OCR (all images) and the cooldown opens', async () => {
    const { service, client, remote, inference } = await setup({
      remote: () => ({ status: 503 }),
      env: { BACKEND_AI_OCR_PROVIDER: 'auto' },
      ocrPdfLocal: async () =>
        localOcr({
          provider: 'vision_vlm',
          text: 'Experience\n\nEducation',
          pages: [
            { page: 1, text: 'Footer' },
            { page: 2, text: 'Experience\n\nEducation' },
          ],
        }),
    });
    const result = await service.extract(input);
    expect(remote.requests).toHaveLength(1);
    expect(client.ocrPdfLocal).toHaveBeenCalledTimes(1);
    expect(client.ocrPdfLocal.mock.calls[0]?.[0]).toMatchObject({
      imageSelection: 'all',
    });
    expect(result.text).toBe(`${HEADER}\nFooter\n\nExperience\n\nEducation`);
    expect(result.warnings).toEqual([
      'API_OCR_FAILED_AI_UNAVAILABLE',
      'PDF_TEXT_EXTRACTED_VIA_VISION_VLM',
    ]);
    expect(result.ocrIdentity?.provider).toBe('vision_vlm');
    expect(inference.ocrRoute()).toEqual({ primary: 'local', fallback: null });
  });

  it('auto: local failure → HTTP OCR over the same manifest, in order, as PNG', async () => {
    const seenMarkers: string[] = [];
    const { service, client, http } = await setup({
      remote: () => ({ status: 503 }),
      env: { BACKEND_AI_OCR_PROVIDER: 'auto' },
      ocrPdfLocal: async () => {
        throw new AiClientError('OCR_ALL_PROVIDERS_FAILED', 'failed', 503);
      },
      httpOcr: async (request) => {
        const form = await new Response(new Uint8Array(request.body), {
          headers: { 'content-type': request.headers['content-type'] ?? '' },
        }).formData();
        const file = form.get('file') as File;
        expect(file.type).toBe('image/png');
        const marker = markerOf(new Uint8Array(await file.arrayBuffer()));
        seenMarkers.push(marker);
        return { json: { text: `HTTP ${marker}` } };
      },
    });
    const result = await service.extract(input);
    expect(seenMarkers).toEqual(['footer', 'experience', 'education']);
    expect(http.requests).toHaveLength(3);
    // manifest was fetched once (remote attempt) and reused, never half/half
    expect(client.getPdfImageManifest).toHaveBeenCalledTimes(1);
    expect(result.text).toBe(
      `${HEADER}\nHTTP footer\n\nHTTP experience\n\nHTTP education`,
    );
    expect(result.ocrIdentity?.provider).toBe('http_ocr');
    expect(result.warnings).toEqual([
      'API_OCR_FAILED_AI_UNAVAILABLE',
      'LOCAL_OCR_FAILED_OCR_ALL_PROVIDERS_FAILED',
      'PDF_TEXT_EXTRACTED_VIA_HTTP_OCR',
    ]);
  });

  it('auto: without an HTTP OCR URL a local failure is surfaced', async () => {
    const { service } = await setup({
      remote: () => ({ status: 503 }),
      env: { BACKEND_AI_OCR_PROVIDER: 'auto' },
      ocrPdfLocal: async () => {
        throw new AiClientError('OCR_BUSY', 'busy', 503);
      },
    });
    expect((await rejection(service.extract(input))).code).toBe('OCR_BUSY');
  });

  it('auto without local fallback never calls local OCR', async () => {
    const { service, client } = await setup({
      remote: () => ({ status: 503 }),
      env: {
        BACKEND_AI_OCR_PROVIDER: 'auto',
        BACKEND_AI_OCR_LOCAL_FALLBACK: 'false',
      },
    });
    expect((await rejection(service.extract(input))).code).toBe(
      'AI_UNAVAILABLE',
    );
    expect(client.ocrPdfLocal).not.toHaveBeenCalled();
  });
});

describe('PdfDocumentService native and local paths', () => {
  const nativeText: PdfNativeText = {
    text: 'Native CV text',
    pageCount: 1,
    textLength: 14,
    warnings: [],
    pages: [{ page: 1, start: 0, end: 14 }],
    links: [],
    hasImages: true,
  };

  it('local OCR keeps the native-only fast path: no OCR, no manifest, no remote', async () => {
    const { service, client, remote } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: nativeText,
    });
    const result = await service.extract(input);
    expect(result).toMatchObject({
      text: 'Native CV text',
      pages: [{ page: 1, start: 0, end: 14 }],
      ocrIdentity: null,
    });
    expect(client.ocrPdfLocal).not.toHaveBeenCalled();
    expect(client.getPdfImageManifest).not.toHaveBeenCalled();
    expect(remote.requests).toHaveLength(0);
  });

  it('local OCR of an image-only PDF maps text to the absolute page, not the image order', async () => {
    const { service, client } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: {
        text: '',
        pageCount: 2,
        textLength: 0,
        warnings: ['PAGE_1_NO_EXTRACTABLE_TEXT', 'PAGE_2_NO_EXTRACTABLE_TEXT'],
        pages: [],
        links: [],
        hasImages: true,
      },
    });
    const result = await service.extract(input);
    expect(client.ocrPdfLocal.mock.calls[0]?.[0]).toMatchObject({
      imageSelection: 'largest',
    });
    expect(result.pages).toEqual([{ page: 2, start: 0, end: 14 }]);
    expect(result.warnings).toEqual([
      'PAGE_1_NO_EXTRACTABLE_TEXT',
      'PDF_TEXT_EXTRACTED_VIA_VISION_VLM',
    ]);
    expect(result.ocrIdentity?.provider).toBe('vision_vlm');
  });

  it('local OCR reads only the pages without native text and keeps native pages as they are', async () => {
    const { service, client } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: nativeMixed,
      ocrPdfLocal: async () =>
        localOcr({
          provider: 'tesseract',
          pages: [{ page: 2, text: 'Scanned page two' }],
        }),
    });
    const result = await service.extract(input);
    expect(client.ocrPdfLocal.mock.calls[0]?.[0]).toMatchObject({
      imageSelection: 'largest',
      pageNumbers: [2],
    });
    expect(result.text).toBe(`${HEADER}\n\nScanned page two`);
    expect(result.pages.map((span) => span.page)).toEqual([1, 2]);
  });

  it('local OCR of an all-native multi-page PDF never runs', async () => {
    const { service, client } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: {
        ...nativeMixed,
        text: `${HEADER}\n\nPage two`,
        textLength: [...HEADER].length + 2 + 8,
        warnings: [],
        pages: [
          { page: 1, start: 0, end: [...HEADER].length },
          {
            page: 2,
            start: [...HEADER].length + 2,
            end: [...HEADER].length + 10,
          },
        ],
      },
    });
    const result = await service.extract(input);
    expect(result.ocrIdentity).toBeNull();
    expect(client.ocrPdfLocal).not.toHaveBeenCalled();
  });

  it('local OCR failure on a mixed PDF sends only the selected pages to HTTP OCR', async () => {
    const { service, client, http } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: nativeMixed,
      ocrPdfLocal: async () => {
        throw new AiClientError('OCR_TIMEOUT', 'timeout', 503);
      },
      httpOcr: () => ({ json: { text: 'from http' } }),
    });
    const result = await service.extract(input);
    expect(client.ocrPdfLocal.mock.calls[0]?.[0]).toMatchObject({
      pageNumbers: [2],
    });
    // Page 2 has one largest image: page 1 (native) is not uploaded.
    expect(http.requests).toHaveLength(1);
    expect(client.getPdfImage.mock.calls.map(([call]) => call.page)).toEqual([
      2,
    ]);
    expect(result.text).toBe(`${HEADER}\n\nfrom http`);
  });

  it('remote outage falls back to a whole-document local OCR with no page selection', async () => {
    const { service, client } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'auto' },
      native: nativeMixed,
      remote: () => ({ status: 503 }),
    });
    await service.extract(input).catch(() => undefined);
    expect(client.ocrPdfLocal).toHaveBeenCalled();
    for (const [request] of client.ocrPdfLocal.mock.calls)
      expect(request).toMatchObject({ imageSelection: 'all' });
    for (const [request] of client.ocrPdfLocal.mock.calls)
      expect(
        (request as { pageNumbers?: number[] }).pageNumbers,
      ).toBeUndefined();
  });

  it('local OCR failure falls to HTTP OCR with the largest image per page', async () => {
    const { service, http } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: { ...nativeMixed, text: '', pages: [], textLength: 0 },
      ocrPdfLocal: async () => {
        throw new AiClientError('OCR_TIMEOUT', 'timeout', 503);
      },
      httpOcr: () => ({ json: { text: 'from http' } }),
    });
    const result = await service.extract(input);
    // one largest image on page 1 and one on page 2 → two uploads
    expect(http.requests).toHaveLength(2);
    expect(result.text).toBe('from http\n\nfrom http');
  });

  it('treats OCR_NO_IMAGES from the tool as "nothing to OCR"', async () => {
    const { service } = await setup({
      env: { BACKEND_AI_OCR_PROVIDER: 'local' },
      native: { ...nativeText, text: '', pages: [], textLength: 0 },
      ocrPdfLocal: async () => {
        throw new AiClientError('OCR_NO_IMAGES', 'none', 422);
      },
    });
    expect((await rejection(service.extract(input))).code).toBe(
      'NO_EXTRACTABLE_TEXT',
    );
  });

  it('OCR disabled: native text is returned, empty is NO_EXTRACTABLE_TEXT', async () => {
    const enabled = await setup({
      env: { BACKEND_AI_OCR_ENABLED: 'false' },
      native: nativeText,
    });
    await expect(enabled.service.extract(input)).resolves.toMatchObject({
      text: 'Native CV text',
      ocrIdentity: null,
    });
    const empty = await setup({
      env: { BACKEND_AI_OCR_ENABLED: 'false' },
      native: { ...nativeText, text: '', pages: [], textLength: 0 },
    });
    const error = await rejection(empty.service.extract(input));
    expect(error.code).toBe('NO_EXTRACTABLE_TEXT');
    expect(empty.client.getPdfImageManifest).not.toHaveBeenCalled();
  });

  it('no text and no images is an error, never an empty success', async () => {
    const { service, client } = await setup({
      native: {
        ...nativeText,
        text: '',
        pages: [],
        textLength: 0,
        hasImages: false,
      },
    });
    expect((await rejection(service.extract(input))).code).toBe(
      'NO_EXTRACTABLE_TEXT',
    );
    expect(client.getPdfImageManifest).not.toHaveBeenCalled();
  });

  it('remote OCR with usable native text and no images skips OCR entirely', async () => {
    const { service, client, remote } = await setup({
      native: { ...nativeText, hasImages: false },
    });
    const result = await service.extract(input);
    expect(result.text).toBe('Native CV text');
    expect(client.getPdfImageManifest).not.toHaveBeenCalled();
    expect(remote.requests).toHaveLength(0);
  });
});
