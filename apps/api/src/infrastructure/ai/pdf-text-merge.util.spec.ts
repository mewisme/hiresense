import { describe, expect, it } from '@jest/globals';
import {
  buildNativePdfText,
  codePointLength,
  mergePageOcr,
  normalizePageText,
  type NativePdfText,
} from './pdf-text-merge.util';

const empty: NativePdfText = {
  text: '',
  pageCount: 3,
  warnings: [
    'PAGE_1_NO_EXTRACTABLE_TEXT',
    'PAGE_2_NO_EXTRACTABLE_TEXT',
    'PAGE_3_NO_EXTRACTABLE_TEXT',
  ],
  pages: [],
  links: ['mailto:a@b.c'],
};

describe('normalizePageText', () => {
  it('normalises dashes, NBSP, zero-width and blank runs like the PDF tool', () => {
    expect(
      normalizePageText('a\u00a0 b\r\n\r\n\r\n\u2013 c\u200b\t d  \n'),
    ).toBe('a b\n\n- c d');
  });

  it('expands Latin ligatures and recomposes decomposed Vietnamese marks but keeps m² and ™', () => {
    expect(
      normalizePageText(
        'o\ufb03ce \ufb01nance Ho\u0302\u0300 50m\u00b2 X\u2122',
      ),
    ).toBe('office finance Hồ 50m\u00b2 X\u2122');
  });
});

describe('buildNativePdfText', () => {
  it('joins normalised pages, skips empty ones and counts code points', () => {
    const native = buildNativePdfText({
      pageCount: 3,
      warnings: ['PAGE_2_TEXT_EXTRACTION_FAILED'],
      pages: [
        { page: 1, text: 'o\ufb03ce \ud83d\ude00\n\n\n' },
        { page: 2, text: '' },
        { page: 3, text: '  \u00a0 ' },
        { page: 4, text: 'B' },
      ],
      links: [],
      hasImages: false,
    });
    expect(native.text).toBe('office \ud83d\ude00\n\nB');
    expect(native.pages).toEqual([
      { page: 1, start: 0, end: 8 },
      { page: 4, start: 10, end: 11 },
    ]);
    expect(native.textLength).toBe(11);
    expect(native.warnings).toEqual([
      'PAGE_2_TEXT_EXTRACTION_FAILED',
      'PAGE_2_NO_EXTRACTABLE_TEXT',
      'PAGE_3_NO_EXTRACTABLE_TEXT',
    ]);
  });
});

describe('mergePageOcr', () => {
  it('restores OCR-only pages at their absolute page numbers and drops resolved warnings', () => {
    const merged = mergePageOcr(empty, {
      provider: 'vision_vlm',
      warnings: ['W'],
      pages: [
        { page: 3, text: 'third' },
        { page: 2, text: '  second\r\nline  ' },
      ],
    });
    expect(merged.text).toBe('second\nline\n\nthird');
    expect(merged.pages).toEqual([
      { page: 2, start: 0, end: 11 },
      { page: 3, start: 13, end: 18 },
    ]);
    expect(merged.warnings).toEqual([
      'PAGE_1_NO_EXTRACTABLE_TEXT',
      'W',
      'PDF_TEXT_EXTRACTED_VIA_VISION_VLM',
    ]);
    expect(merged.links).toEqual(['mailto:a@b.c']);
    expect(merged.textLength).toBe(merged.text.length);
  });

  it('keeps native text first, appends only new OCR lines and never reorders pages', () => {
    const merged = mergePageOcr(
      {
        text: 'Header\nShared',
        pageCount: 2,
        warnings: [],
        pages: [{ page: 1, start: 0, end: 13 }],
        links: [],
      },
      {
        provider: 'p',
        warnings: [],
        pages: [
          { page: 1, text: 'Shared\nOnly OCR' },
          { page: 2, text: 'Page two' },
        ],
      },
    );
    expect(merged.text).toBe('Header\nShared\nOnly OCR\n\nPage two');
    expect(merged.pages.map((span) => span.page)).toEqual([1, 2]);
  });

  it('indexes native text and spans by code points (emoji before repeated text)', () => {
    const native = '😀 Việt\n\nViệt';
    const first = [...'😀 Việt'].length;
    const merged = mergePageOcr(
      {
        text: native,
        pageCount: 2,
        warnings: [],
        pages: [
          { page: 1, start: 0, end: first },
          { page: 2, start: first + 2, end: first + 2 + 4 },
        ],
        links: [],
      },
      { provider: 'p', warnings: [], pages: [{ page: 2, text: 'Việt\nthêm' }] },
    );
    expect(merged.text).toBe('😀 Việt\n\nViệt\nthêm');
    const points = [...merged.text];
    for (const span of merged.pages)
      expect(points.slice(span.start, span.end).join('')).toBe(
        span.page === 1 ? '😀 Việt' : 'Việt\nthêm',
      );
    expect(merged.textLength).toBe(codePointLength(merged.text));
  });

  it('returns empty text when nothing was recovered', () => {
    expect(
      mergePageOcr(empty, {
        provider: 'p',
        warnings: [],
        pages: [{ page: 1, text: '   ' }],
      }).text,
    ).toBe('');
  });
});
