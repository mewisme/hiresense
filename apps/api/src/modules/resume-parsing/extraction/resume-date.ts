/**
 * Port of apps/ai parsers/resume_date.py.
 *
 * Dates are ISO `YYYY-MM-DD` strings (always the 1st of the month for parsed
 * tokens); they compare chronologically as strings. Spans are UTF-16 indices
 * into the original, unmodified line (see source-text.util.ts).
 */
import {
  collapseSpaces,
  normalizeParserText,
  pyRegExp,
  splitLines,
} from './source-text.util';

export type IsoDate = string;
export type DatePrecisionCode = 'YEAR' | 'MONTH' | 'DAY';

const MONTHS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12,
  }),
);

export const MONTH_NAME_PATTERN =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export const NUMERIC_MONTH_YEAR_PATTERN = '(?:0?[1-9]|1[0-2])[/.-]\\d{4}';
export const ISO_MONTH_PATTERN = '\\d{4}[/.-](?:0?[1-9]|1[0-2])';
export const VI_MONTH_PATTERN =
  'tháng\\s+(?:0?[1-9]|1[0-2])(?:\\s*[/.-]\\s*|\\s+)\\d{4}';
/** Regex sources; compile with `pyRegExp`. */
export const DATE_TOKEN_PATTERN = `(?:${MONTH_NAME_PATTERN}\\s+\\d{4}|${NUMERIC_MONTH_YEAR_PATTERN}|${ISO_MONTH_PATTERN}|${VI_MONTH_PATTERN}|\\d{4})`;
export const CURRENT_PATTERN =
  '(?:(?:to|đến|tới|until)\\s+)?(?:present|current|now|hiện\\s+tại|hiện\\s+nay|nay)';
const DATE_RANGE_SOURCE = `(?<!\\w)(?<start>${DATE_TOKEN_PATTERN})\\s*(?:-|–|—|to|đến|tới)\\s*(?<end>${DATE_TOKEN_PATTERN}|${CURRENT_PATTERN})(?!\\w)`;
const DATE_RANGE_PATTERN = pyRegExp(DATE_RANGE_SOURCE, 'dgi');

const CURRENT_FULL = pyRegExp(`^${CURRENT_PATTERN}$`, 'i');
const ISO_MONTH_FULL = pyRegExp('^(\\d{4})[/.-](\\d{1,2})$');
const NUMERIC_MONTH_FULL = pyRegExp('^(\\d{1,2})[/.-](\\d{4})$');
const VI_MONTH_FULL = pyRegExp(
  '^tháng\\s+(\\d{1,2})(?:\\s*[/.-]\\s*|\\s+)(\\d{4})$',
);
const MONTH_NAME_FULL = pyRegExp(`^(${MONTH_NAME_PATTERN})\\s+(\\d{4})$`, 'i');
const YEAR_FULL = pyRegExp('^(\\d{4})$');
const DAY_FULL = pyRegExp(
  '^(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2})$',
);

export interface ParsedDateRange {
  startDate: IsoDate;
  endDate: IsoDate | null;
  isCurrent: boolean;
  spanStart: number;
  spanEnd: number;
  rawStart: string;
  rawEnd: string;
  rawText: string;
}

const COMBINING = /^\p{M}$/u;

/**
 * NFKC view of one line whose characters map back to original clusters. Built
 * once per line from starter-plus-combining-mark clusters, so NFC and NFD
 * sources match identically while every reported span still indexes the
 * original, unmodified text.
 */
class NormalizedView {
  readonly text: string;
  private readonly starts: number[] | null = null;
  private readonly ends: number[] | null = null;

  constructor(value: string) {
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7f]*$/.test(value)) {
      this.text = value;
      return;
    }
    const characters: string[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    let index = 0;
    while (index < value.length) {
      let end = index + (value.codePointAt(index)! > 0xffff ? 2 : 1);
      while (end < value.length) {
        const code = value.codePointAt(end)!;
        const char = String.fromCodePoint(code);
        if (!COMBINING.test(char)) break;
        end += char.length;
      }
      const normalized = value.slice(index, end).normalize('NFKC');
      // One entry per UTF-16 unit of the normalized text so regex indices map
      // straight back to the owning source cluster.
      for (let unit = 0; unit < normalized.length; unit += 1) {
        characters.push(normalized[unit]);
        starts.push(index);
        ends.push(end);
      }
      index = end;
    }
    this.text = characters.join('');
    this.starts = starts;
    this.ends = ends;
  }

  originalSpan(start: number, end: number): [number, number] {
    if (!this.starts || !this.ends) return [start, end];
    return [this.starts[start], this.ends[end - 1]];
  }
}

export function makeIsoDate(year: number, month: number, day = 1): IsoDate {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate()
  )
    throw new RangeError(`Invalid date: ${year}-${month}-${day}`);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Month ordinal `year * 12 + month - 1` of an ISO date. */
export function monthIndex(value: IsoDate): number {
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
}

/** All valid date ranges in a line, with spans in original coordinates. */
export function findDateRanges(
  line: string,
  referenceDate: IsoDate | null = null,
): ParsedDateRange[] {
  const view = new NormalizedView(line);
  const ranges: ParsedDateRange[] = [];
  for (const match of view.text.matchAll(DATE_RANGE_PATTERN)) {
    const parsed = buildRange(line, view, match, referenceDate);
    if (parsed) ranges.push(parsed);
  }
  return ranges;
}

/** Number of date-range-shaped tokens, valid or not, across all lines. */
export function countDateRanges(text: string): number {
  let total = 0;
  for (const line of splitLines(text)) {
    total += [...new NormalizedView(line).text.matchAll(DATE_RANGE_PATTERN)]
      .length;
  }
  return total;
}

export function hasDateRange(line: string): boolean {
  const pattern = new RegExp(DATE_RANGE_PATTERN.source, 'iu');
  return pattern.test(new NormalizedView(line).text);
}

export function parseDateRange(
  line: string,
  referenceDate: IsoDate | null = null,
): ParsedDateRange | null {
  const view = new NormalizedView(line);
  const pattern = new RegExp(DATE_RANGE_PATTERN.source, 'diu');
  const match = pattern.exec(view.text);
  if (!match) return null;
  return buildRange(line, view, match, referenceDate);
}

function buildRange(
  line: string,
  view: NormalizedView,
  match: RegExpMatchArray,
  referenceDate: IsoDate | null,
): ParsedDateRange | null {
  const indices = match.indices as RegExpIndicesArray;
  const groups = indices.groups as Record<string, [number, number]>;
  const startSpan = view.originalSpan(...groups.start);
  const endSpan = view.originalSpan(...groups.end);
  const whole = indices[0] as [number, number];
  const [spanStart, spanEnd] = view.originalSpan(whole[0], whole[1]);
  const rawStart = line.slice(startSpan[0], startSpan[1]);
  const rawEnd = line.slice(endSpan[0], endSpan[1]);

  let startDate: IsoDate;
  let endDate: IsoDate | null;
  let isCurrent: boolean;
  try {
    startDate = parseDateToken(rawStart, false);
    isCurrent = isCurrentToken(rawEnd);
    endDate = isCurrent ? null : parseDateToken(rawEnd, true);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }

  if (isCurrent && referenceDate !== null && startDate > referenceDate)
    return null;
  if (!isCurrent && endDate !== null && endDate < startDate) return null;

  return {
    startDate,
    endDate,
    isCurrent,
    spanStart,
    spanEnd,
    rawStart,
    rawEnd,
    rawText: line.slice(spanStart, spanEnd),
  };
}

/** Throws `RangeError` for unsupported or impossible tokens (Python ValueError). */
export function parseDateToken(value: string, end: boolean): IsoDate {
  const normalized = normalizeText(value);

  let match = ISO_MONTH_FULL.exec(normalized);
  if (match) return makeIsoDate(Number(match[1]), Number(match[2]));

  match = NUMERIC_MONTH_FULL.exec(normalized);
  if (match) return makeIsoDate(Number(match[2]), Number(match[1]));

  match = VI_MONTH_FULL.exec(normalized);
  if (match) return makeIsoDate(Number(match[2]), Number(match[1]));

  match = MONTH_NAME_FULL.exec(normalized);
  if (match)
    return makeIsoDate(
      Number(match[2]),
      MONTHS.get(match[1].toLowerCase()) as number,
    );

  match = YEAR_FULL.exec(normalized);
  if (match) return makeIsoDate(Number(match[1]), end ? 12 : 1);

  throw new RangeError(`Unsupported date token: ${value}`);
}

/** YEAR, MONTH or DAY for a date token; null for current/unsupported tokens. */
export function dateTokenPrecision(token: string): DatePrecisionCode | null {
  const normalized = normalizeText(token);
  if (isCurrentToken(normalized)) return null;
  if (DAY_FULL.test(normalized)) return 'DAY';
  if (YEAR_FULL.test(normalized)) return 'YEAR';
  if (
    ISO_MONTH_FULL.test(normalized) ||
    NUMERIC_MONTH_FULL.test(normalized) ||
    VI_MONTH_FULL.test(normalized) ||
    MONTH_NAME_FULL.test(normalized)
  )
    return 'MONTH';
  return null;
}

export function isCurrentToken(value: string): boolean {
  return CURRENT_FULL.test(normalizeText(value));
}

export function normalizeText(value: string): string {
  return collapseSpaces(normalizeParserText(value));
}
