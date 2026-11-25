/**
 * Text primitives shared by the resume rule modules ported from the former
 * apps/ai `parsers/` package.
 *
 * Offset contract (applies to every module in this folder):
 *  - Rule functions index the exact `string` they are given in UTF-16 code
 *    units, because JS regexes and `slice` do. Those offsets are *internal*.
 *  - Serialized evidence (ProfileSpan, sections, pages, ResumeIntelligence*)
 *    uses Unicode code points, 0-based, end exclusive, page 1-based. Convert
 *    once per source with {@link SourceOffsets} at the serialization boundary
 *    (`toCodePoint`) and convert incoming page spans with `toUtf16` before
 *    handing them to `pageForOffset`.
 */

const WORD_CLASS = '\\p{L}\\p{N}_';
// Python `str.isspace()` set (also what `re` `\s` matches for str patterns).
const SPACE_CLASS =
  '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const WORD_BOUNDARY = `(?:(?<=[${WORD_CLASS}])(?![${WORD_CLASS}])|(?<![${WORD_CLASS}])(?=[${WORD_CLASS}]))`;

/**
 * Compile a Python-`re`-style source into a JS RegExp with Unicode word
 * semantics: `\b`, `\w`, `\W`, `\s`, `\S` follow Python's str behavior
 * (JS `\b`/`\w` are ASCII-only even with the `u` flag). `\d` stays ASCII; the
 * date pipeline only sees NFKC text. The `u` flag is always added, so write
 * escapes accordingly (no `\-` outside classes). Inside classes only `\s` and
 * `\w` are rewritten.
 */
export function pyRegExp(source: string, flags = ''): RegExp {
  let out = '';
  let inClass = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '\\') {
      const next = source[index + 1] ?? '';
      index += 1;
      if (inClass) {
        if (next === 's') out += SPACE_CLASS;
        else if (next === 'w') out += WORD_CLASS;
        else out += `\\${next}`;
      } else if (next === 'b') out += WORD_BOUNDARY;
      else if (next === 's') out += `[${SPACE_CLASS}]`;
      else if (next === 'S') out += `[^${SPACE_CLASS}]`;
      else if (next === 'w') out += `[${WORD_CLASS}]`;
      else if (next === 'W') out += `[^${WORD_CLASS}]`;
      else out += `\\${next}`;
      continue;
    }
    if (char === '[' && !inClass) inClass = true;
    else if (char === ']' && inClass) inClass = false;
    out += char;
  }
  return new RegExp(out, flags.includes('u') ? flags : `${flags}u`);
}

const SURROGATE = /[\ud800-\udfff]/;
// eslint-disable-next-line no-control-regex
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/gu;
const SPACE_RUN = pyRegExp('\\s+', 'g');
const SPACE_CHARS = new Set([...'\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680']);

function isPySpace(char: string): boolean {
  if (SPACE_CHARS.has(char)) return true;
  const code = char.charCodeAt(0);
  return (
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** Python `str.splitlines(keepends)`. */
export function splitLines(text: string, keepEnds = false): string[] {
  const lines: string[] = [];
  let position = 0;
  for (const match of text.matchAll(LINE_BREAK)) {
    const end = match.index + match[0].length;
    lines.push(text.slice(position, keepEnds ? end : match.index));
    position = end;
  }
  if (position < text.length) lines.push(text.slice(position));
  return lines;
}

export function pyLstrip(value: string): string {
  let start = 0;
  while (start < value.length && isPySpace(value[start])) start += 1;
  return value.slice(start);
}

export function pyRstrip(value: string): string {
  let end = value.length;
  while (end > 0 && isPySpace(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

/** Python `str.strip()` (Unicode whitespace, not JS `trim`). */
export function pyStrip(value: string): string {
  return pyLstrip(pyRstrip(value));
}

/** Python `str.strip(chars)`; `chars` are single UTF-16 units. */
export function stripChars(value: string, chars: string): string {
  return rstripChars(lstripChars(value, chars), chars);
}

export function lstripChars(value: string, chars: string): string {
  let start = 0;
  while (start < value.length && chars.includes(value[start])) start += 1;
  return value.slice(start);
}

export function rstripChars(value: string, chars: string): string {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

/** Python `re.sub(r"\s+", " ", value)`. */
export function collapseSpaces(value: string): string {
  return value.replace(SPACE_RUN, ' ');
}

/** `normalize_text` shared by the Python parser modules. */
export function normalizeParserText(value: string): string {
  return collapseSpaces(pyStrip(value.normalize('NFKC')).toLowerCase());
}

/** Approximation of Python `str.casefold()` for dedupe keys. */
export function pyCasefold(value: string): string {
  return value
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .replaceAll('ẞ', 'ss')
    .replaceAll('ς', 'σ')
    .replaceAll('ſ', 's');
}

/** Python `len(str)`: Unicode code points. */
export function codePointLength(value: string): number {
  if (!SURROGATE.test(value)) return value.length;
  let count = 0;
  for (const _ of value) count += 1;
  return count;
}

/** Python `value[:limit]` for a code-point limit. */
export function truncateCodePoints(value: string, limit: number): string {
  if (value.length <= limit) return value;
  if (!SURROGATE.test(value)) return value.slice(0, limit);
  let units = 0;
  let count = 0;
  for (const char of value) {
    if (count === limit) break;
    units += char.length;
    count += 1;
  }
  return value.slice(0, units);
}

export interface LiteralSpan {
  /** UTF-16 offsets into the source. */
  utf16Start: number;
  utf16End: number;
  /** Unicode code point offsets, end exclusive. */
  start: number;
  end: number;
}

/**
 * UTF-16 index <-> Unicode code point offset mapping for one source text.
 * Built once; all lookups are O(1). Sources without surrogate pairs use an
 * identity mapping and allocate nothing.
 */
export class SourceOffsets {
  readonly text: string;
  /** Length in code points. */
  readonly length: number;
  private readonly cpAtUnit: Uint32Array | null = null;
  private readonly unitAtCp: Uint32Array | null = null;

  constructor(text: string) {
    this.text = text;
    if (!SURROGATE.test(text)) {
      this.length = text.length;
      return;
    }
    const cpAtUnit = new Uint32Array(text.length + 1);
    const unitAtCp: number[] = [];
    let unit = 0;
    let cp = 0;
    while (unit < text.length) {
      const code = text.codePointAt(unit) as number;
      const width = code > 0xffff ? 2 : 1;
      unitAtCp.push(unit);
      for (let inner = 0; inner < width; inner += 1)
        cpAtUnit[unit + inner] = cp;
      unit += width;
      cp += 1;
    }
    cpAtUnit[text.length] = cp;
    unitAtCp.push(text.length);
    this.cpAtUnit = cpAtUnit;
    this.unitAtCp = Uint32Array.from(unitAtCp);
    this.length = cp;
  }

  /** Code point offset for a UTF-16 index (0..text.length). */
  toCodePoint(utf16Index: number): number {
    if (utf16Index < 0 || utf16Index > this.text.length)
      throw new RangeError(`UTF-16 index out of range: ${utf16Index}`);
    return this.cpAtUnit ? this.cpAtUnit[utf16Index] : utf16Index;
  }

  /** UTF-16 index for a code point offset (0..length). */
  toUtf16(codePoint: number): number {
    if (
      !Number.isInteger(codePoint) ||
      codePoint < 0 ||
      codePoint > this.length
    )
      throw new RangeError(`Code point offset out of range: ${codePoint}`);
    return this.unitAtCp ? this.unitAtCp[codePoint] : codePoint;
  }

  /** Python `text[start:end]` in code point coordinates. */
  slice(start: number, end: number): string {
    return this.text.slice(this.toUtf16(start), this.toUtf16(end));
  }

  /** Span of a UTF-16 range in both coordinate systems. */
  span(utf16Start: number, utf16End: number): LiteralSpan {
    return {
      utf16Start,
      utf16End,
      start: this.toCodePoint(utf16Start),
      end: this.toCodePoint(utf16End),
    };
  }

  /**
   * Every non-overlapping-or-overlapping occurrence of `literal` (verbatim,
   * no normalization) in source order. Overlaps advance one code point like
   * repeated `str.find(literal, previous + 1)`.
   */
  findAll(literal: string): LiteralSpan[] {
    const spans: LiteralSpan[] = [];
    if (!literal) return spans;
    let from = 0;
    for (;;) {
      const index = this.text.indexOf(literal, from);
      if (index === -1) break;
      spans.push(this.span(index, index + literal.length));
      from = index + (this.text.codePointAt(index)! > 0xffff ? 2 : 1);
    }
    return spans;
  }

  /** First occurrence at or after the code point offset `fromCodePoint`. */
  find(literal: string, fromCodePoint = 0): LiteralSpan | null {
    if (!literal) return null;
    const index = this.text.indexOf(literal, this.toUtf16(fromCodePoint));
    return index === -1 ? null : this.span(index, index + literal.length);
  }

  /** True when `text[start:end] == literal` in code point coordinates. */
  matchesAt(literal: string, start: number, end: number): boolean {
    if (start < 0 || end > this.length || start > end) return false;
    return this.slice(start, end) === literal;
  }
}

export interface LayoutMatch {
  text: string;
  start: number;
  end: number;
}

function lowerBound(values: Uint32Array, target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid] < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Whitespace-tolerant quote lookup with a map back to the exact source.
 * Every whitespace run collapses to one space; every other UTF-16 unit is
 * kept verbatim (no case/Unicode folding, no fuzzy matching). Built once per
 * text; `within` returns cheap views over the same maps. Offsets are UTF-16,
 * end-exclusive and relative to the view.
 */
export class LayoutQuoteIndex {
  private readonly text: string;
  private readonly normalized: string;
  /** Source start / end (exclusive) of each normalized unit. */
  private readonly starts: Uint32Array;
  private readonly ends: Uint32Array;
  private readonly base: number;
  readonly length: number;

  constructor(text: string);
  constructor(
    text: string,
    parent: LayoutQuoteIndex,
    start: number,
    end: number,
  );
  constructor(
    text: string,
    parent?: LayoutQuoteIndex,
    start = 0,
    end = text.length,
  ) {
    this.text = text;
    this.base = start;
    this.length = end - start;
    if (parent) {
      this.normalized = parent.normalized;
      this.starts = parent.starts;
      this.ends = parent.ends;
      return;
    }
    const starts = new Uint32Array(text.length);
    const ends = new Uint32Array(text.length);
    const parts: string[] = [];
    let count = 0;
    let index = 0;
    while (index < text.length) {
      const char = text[index];
      if (isPySpace(char)) {
        let stop = index + 1;
        while (stop < text.length && isPySpace(text[stop])) stop += 1;
        parts.push(' ');
        starts[count] = index;
        ends[count] = stop;
        count += 1;
        index = stop;
      } else {
        parts.push(char);
        starts[count] = index;
        ends[count] = index + 1;
        count += 1;
        index += 1;
      }
    }
    this.normalized = parts.join('');
    this.starts = starts.slice(0, count);
    this.ends = ends.slice(0, count);
  }

  /** A view over `[start, end)` of this view; shares the normalized maps. */
  within(start: number, end: number): LayoutQuoteIndex {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > this.length
    )
      throw new RangeError('Layout view is out of range');
    return new LayoutQuoteIndex(
      this.text,
      this,
      this.base + start,
      this.base + end,
    );
  }

  /**
   * Locate `quote` modulo whitespace runs. With `requireUnique` (default) a
   * second occurrence, even an overlapping one, rejects the quote.
   */
  locate(quote: string, requireUnique = true): LayoutMatch | null {
    const needle = collapseSpaces(pyStrip(quote));
    if (!needle) return null;
    const low = lowerBound(this.starts, this.base);
    const high = lowerBound(this.starts, this.base + this.length);
    const first = this.normalized.indexOf(needle, low);
    if (first === -1 || first + needle.length > high) return null;
    if (requireUnique) {
      const second = this.normalized.indexOf(needle, first + 1);
      if (second !== -1 && second + needle.length <= high) return null;
    }
    const start = this.starts[first];
    const end = this.ends[first + needle.length - 1];
    return {
      text: this.text.slice(start, end),
      start: start - this.base,
      end: end - this.base,
    };
  }
}
