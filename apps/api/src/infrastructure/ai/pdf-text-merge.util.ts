import type {
  PdfNativeTextResponse,
  ResumeTextPageSpan,
} from '@hiresense/types';

const NON_STANDARD_DASHES = /[\u2010-\u2015\ufe58\ufe63\uff0d\ue088\ue089]/g;
// eslint-disable-next-line no-misleading-character-class -- ZWNJ/ZWJ are stripped as individual code points
const PUA_OR_ZERO_WIDTH = /[\u200b\u200c\u200d\ufeff\ue000-\uf8ff]/g;
// Python str.splitlines() boundaries.
// eslint-disable-next-line no-control-regex -- intentional \x1c-\x1e separators
const LINE_BREAKS = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

/** The single page normalisation for every PDF text source (native and OCR). */
const LIGATURES: Record<string, string> = {
  '\ufb00': 'ff',
  '\ufb01': 'fi',
  '\ufb02': 'fl',
  '\ufb03': 'ffi',
  '\ufb04': 'ffl',
  '\ufb05': 'st',
  '\ufb06': 'st',
};

/** Expands Latin ligatures and recomposes NFD marks. */
export function normalizePageText(value: string): string {
  const text = value
    .replace(/[\ufb00-\ufb06]/g, (ch) => LIGATURES[ch] ?? ch)
    .normalize('NFC')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(NON_STANDARD_DASHES, '-')
    .replace(PUA_OR_ZERO_WIDTH, '');
  const lines = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());
  const normalized: string[] = [];
  let previousBlank = false;
  for (const line of lines) {
    if (!line) {
      if (!previousBlank && normalized.length > 0) normalized.push('');
      previousBlank = true;
      continue;
    }
    normalized.push(line);
    previousBlank = false;
  }
  return normalized.join('\n').trim();
}

function splitLines(value: string): string[] {
  if (!value) return [];
  const lines = value.split(LINE_BREAKS);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Number of Unicode code points (offsets are code points, as in Python). */
export function codePointLength(value: string): number {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

/** Slices a string by Unicode code-point offsets; mapping is built once per text. */
class CodePointSlicer {
  private readonly starts: number[] | null;

  constructor(private readonly text: string) {
    if (!/[\ud800-\udbff]/.test(text)) {
      this.starts = null;
      return;
    }
    const starts: number[] = [];
    let unit = 0;
    for (const point of text) {
      starts.push(unit);
      unit += point.length;
    }
    starts.push(unit);
    this.starts = starts;
  }

  slice(start: number, end: number): string {
    if (!this.starts) return this.text.slice(start, end);
    const last = this.starts.length - 1;
    return this.text.slice(
      this.starts[Math.min(start, last)],
      this.starts[Math.min(end, last)],
    );
  }
}

export interface NativePdfText {
  text: string;
  pageCount: number;
  warnings: string[];
  pages: ResumeTextPageSpan[];
  links: string[];
}

export interface PageOcrText {
  provider: string;
  warnings: string[];
  pages: Array<{ page: number; text: string }>;
}

export interface MergedPdfText extends NativePdfText {
  textLength: number;
}

export interface PdfNativeText extends MergedPdfText {
  hasImages: boolean;
}

/**
 * Raw per-page PDF text → normalised joined text with page spans. Pages are
 * joined by a blank line; spans are 1-based [start, end) in Unicode code points
 * and skip pages without text.
 */
export function buildNativePdfText(raw: PdfNativeTextResponse): PdfNativeText {
  const warnings = [...raw.warnings];
  const texts: string[] = [];
  const pages: ResumeTextPageSpan[] = [];
  let offset = 0;
  for (const entry of raw.pages) {
    const text = normalizePageText(entry.text);
    if (!text) {
      warnings.push(`PAGE_${entry.page}_NO_EXTRACTABLE_TEXT`);
      continue;
    }
    if (texts.length > 0) offset += 2;
    const length = codePointLength(text);
    pages.push({ page: entry.page, start: offset, end: offset + length });
    offset += length;
    texts.push(text);
  }
  return {
    text: texts.join('\n\n'),
    pageCount: raw.pageCount,
    textLength: offset,
    warnings,
    pages,
    links: raw.links,
    hasImages: raw.hasImages,
  };
}

/**
 * Native text stays the primary source; OCR lines absent from a page's native
 * text are appended, pages with no native text are restored from OCR. Page
 * spans are 1-based [start, end) in Unicode code points of the joined text.
 */
export function mergePageOcr(
  native: NativePdfText,
  ocr: PageOcrText,
): MergedPdfText {
  const slicer = new CodePointSlicer(native.text);
  const nativePages = new Map<number, string>();
  for (const span of native.pages)
    nativePages.set(span.page, slicer.slice(span.start, span.end));
  const ocrPages = new Map<number, string>();
  for (const entry of ocr.pages) {
    const text = normalizePageText(entry.text);
    const existing = ocrPages.get(entry.page);
    ocrPages.set(
      entry.page,
      existing && text ? `${existing}\n\n${text}` : (existing ?? text),
    );
  }

  const texts: string[] = [];
  const spans: ResumeTextPageSpan[] = [];
  const restored = new Set<number>();
  let offset = 0;
  for (let number = 1; number <= native.pageCount; number++) {
    const original = nativePages.get(number) ?? '';
    const transcription = ocrPages.get(number) ?? '';
    let value: string;
    if (original) {
      const known = new Set(splitLines(original));
      const extra = splitLines(transcription)
        .filter((line) => !known.has(line))
        .join('\n');
      value = original + (extra.trim() ? `\n${extra}` : '');
    } else {
      value = transcription;
      if (value) restored.add(number);
    }
    if (!value) continue;
    if (texts.length > 0) offset += 2;
    const length = codePointLength(value);
    spans.push({ page: number, start: offset, end: offset + length });
    offset += length;
    texts.push(value);
  }
  const resolved = new Set(
    [...restored].map((number) => `PAGE_${number}_NO_EXTRACTABLE_TEXT`),
  );
  const text = texts.join('\n\n');
  return {
    text,
    textLength: codePointLength(text),
    pageCount: native.pageCount,
    pages: spans,
    links: native.links,
    warnings: [
      ...native.warnings.filter((warning) => !resolved.has(warning)),
      ...ocr.warnings,
      `PDF_TEXT_EXTRACTED_VIA_${ocr.provider.toUpperCase()}`,
    ],
  };
}
