/**
 * Pure rule functions that derive normalized profile values from source text.
 * Port of apps/ai parsers/resume_profile_rules.py.
 *
 * Every value returned here is computed by code from quoted or regex-found
 * text; no model output is normalized or trusted here. Offsets are UTF-16
 * indices into the text passed in plus the caller's `offset` (see
 * source-text.util.ts for the serialization contract).
 */
import type {
  DegreeLevel,
  ResumeProfileCareerGap,
  ResumeProfileDerived,
} from '@hiresense/types';
import {
  DATE_TOKEN_PATTERN,
  dateTokenPrecision,
  findDateRanges,
  monthIndex,
  parseDateRange,
  parseDateToken,
  type DatePrecisionCode,
  type IsoDate,
} from './resume-date';
import { findGraduation } from './resume-education';
import {
  codePointLength,
  pyCasefold,
  pyLstrip,
  pyRegExp,
  pyRstrip,
  pyStrip,
  splitLines,
  stripChars,
  truncateCodePoints,
} from './source-text.util';

const BULLET_PREFIX = pyRegExp('^[\\s•●▪◦‣·\\-–—*]+');
export const CAREER_GAP_MIN_MONTHS = 6;
export const DEGREE_RANK: Readonly<Record<DegreeLevel, number>> = {
  HIGH_SCHOOL: 1,
  ASSOCIATE: 2,
  BACHELOR: 3,
  MASTER: 4,
  DOCTORATE: 5,
};
const isDegreeLevel = (value: unknown): value is DegreeLevel =>
  typeof value === 'string' && Object.hasOwn(DEGREE_RANK, value);

// --------------------------------------------------------------------------- //
// Employment type
// --------------------------------------------------------------------------- //

export type RuleEmploymentType =
  | 'INTERNSHIP'
  | 'FREELANCE'
  | 'PART_TIME'
  | 'CONTRACT'
  | 'VOLUNTEER'
  | 'FULL_TIME';

const EMPLOYMENT_RULES: ReadonlyArray<readonly [RuleEmploymentType, RegExp]> = [
  ['INTERNSHIP', pyRegExp('\\b(?:intern|internship|trainee)\\b|thực tập', 'i')],
  ['FREELANCE', pyRegExp('\\bfreelance(?:r)?\\b|tự do', 'i')],
  ['PART_TIME', pyRegExp('\\bpart-?\\s?time\\b|bán thời gian', 'i')],
  ['CONTRACT', pyRegExp('\\b(?:contract|contractor)\\b|hợp đồng', 'i')],
  ['VOLUNTEER', pyRegExp('\\bvolunteer\\b|tình nguyện', 'i')],
  ['FULL_TIME', pyRegExp('\\bfull-?\\s?time\\b|toàn thời gian', 'i')],
];

/** Employment type from keywords in the job title and the entry's first lines. */
export function employmentTypeFor(
  title: string | null | undefined,
  firstLines: string | null | undefined,
): RuleEmploymentType | null {
  const haystack = [title, firstLines]
    .filter((part): part is string => !!part)
    .join(' ')
    .normalize('NFC');
  if (!pyStrip(haystack)) return null;
  for (const [code, pattern] of EMPLOYMENT_RULES)
    if (pattern.test(haystack)) return code;
  return null;
}

// --------------------------------------------------------------------------- //
// Degree level (port of EDUCATION_DEGREE_LEVELS patterns in
// apps/api/src/modules/matching/services/baseline-education-matching.service.ts)
// --------------------------------------------------------------------------- //

const DEGREE_PATTERNS: ReadonlyArray<readonly [DegreeLevel, RegExp]> = [
  [
    'DOCTORATE',
    pyRegExp(
      '\\b(ph\\.?\\s*d\\.?|dphil|doctorate|doctoral|doctor of|tien si)\\b',
      'i',
    ),
  ],
  [
    'MASTER',
    pyRegExp(
      "\\b(m\\.?\\s*s\\.?c?\\.?|m\\.?\\s*a\\.?|m\\.?\\s*eng\\.?|mba|ll\\.?\\s*m\\.?|master'?s?|thac si)\\b",
      'i',
    ),
  ],
  [
    'BACHELOR',
    pyRegExp(
      "\\b(b\\.?\\s*s\\.?c?\\.?|b\\.?\\s*a\\.?|b\\.?\\s*eng\\.?|ll\\.?\\s*b\\.?|bachelor'?s?|undergraduate|cu nhan|dai hoc)\\b",
      'i',
    ),
  ],
  [
    'ASSOCIATE',
    pyRegExp(
      '\\b(associate|a\\.?\\s*s\\.?|a\\.?\\s*a\\.?|diploma|cao dang)\\b',
      'i',
    ),
  ],
  [
    'HIGH_SCHOOL',
    pyRegExp(
      '\\b(high\\s*school|secondary|ged|thpt|trung hoc|tot nghiep thpt)\\b',
      'i',
    ),
  ],
];
const DEGREE_SEPARATORS = pyRegExp('[_/|,;]+', 'g');
const SPACE_RUN = pyRegExp('\\s+', 'g');

export function degreeLevelFor(
  degree: string | null | undefined,
): DegreeLevel | null {
  if (!degree) return null;
  let normalized = degree
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'd')
    .toLowerCase();
  normalized = normalized.replace(DEGREE_SEPARATORS, ' ');
  normalized = pyStrip(normalized.replace(SPACE_RUN, ' '));
  if (!normalized) return null;
  const upper = normalized.toUpperCase();
  if (isDegreeLevel(upper)) return upper;
  for (const [code, pattern] of DEGREE_PATTERNS)
    if (pattern.test(normalized)) return code;
  return null;
}

// --------------------------------------------------------------------------- //
// GPA
// --------------------------------------------------------------------------- //

const GPA_PATTERN = pyRegExp(
  '(?:\\bC?GPA\\b|điểm trung bình)\\s*[:\\-–]?\\s*' +
    '(?<raw>(?<value>\\d{1,2}(?:[.,]\\d{1,2})?)(?:\\s*/\\s*(?<scale>\\d{1,3}(?:[.,]\\d{1,2})?))?)',
  'i',
);

export interface Gpa {
  raw: string;
  value: number | null;
  scale: number | null;
}

export function gpaFor(text: string | null | undefined): Gpa | null {
  if (!text) return null;
  const match = GPA_PATTERN.exec(text);
  if (match === null) return null;
  const groups = match.groups as Record<string, string | undefined>;
  let value = toFloat(groups.value);
  let scale = groups.scale ? toFloat(groups.scale) : null;
  if (value !== null && scale !== null && (scale <= 0 || value > scale)) {
    value = null;
    scale = null;
  }
  return { raw: pyStrip(groups.raw as string), value, scale };
}

function toFloat(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

// --------------------------------------------------------------------------- //
// Line helpers
// --------------------------------------------------------------------------- //

export interface SourceLine {
  text: string;
  start: number;
  end: number;
}

/** Non-empty lines stripped of bullets, with absolute offsets of the content. */
export function iterContentLines(text: string, offset: number): SourceLine[] {
  const lines: SourceLine[] = [];
  let position = 0;
  for (const raw of splitLines(text, true)) {
    const body = raw.replace(/[\r\n]+$/u, '');
    const bullet = BULLET_PREFIX.exec(body);
    const lead = bullet ? bullet[0].length : 0;
    const content = pyRstrip(body.slice(lead));
    if (content) {
      lines.push({
        text: content,
        start: offset + position + lead,
        end: offset + position + lead + content.length,
      });
    }
    position += raw.length;
  }
  return lines;
}

// --------------------------------------------------------------------------- //
// Languages
// --------------------------------------------------------------------------- //

const LANGUAGE_NAME_SPLIT = pyRegExp('[:–—(]|\\s-|-\\s');
const CEFR_PATTERN = pyRegExp('\\b([ABC][12])\\b');
const NATIVE_PATTERN = pyRegExp(
  'native|bản ngữ|mother tongue|tiếng mẹ đẻ',
  'i',
);
const TEST_NAMES = [
  'IELTS',
  'TOEIC',
  'TOEFL',
  'JLPT',
  'HSK',
  'TOPIK',
  'DELF',
  'DELE',
  'Goethe',
  'TestDaF',
];
const TEST_PATTERN = pyRegExp(`\\b(${TEST_NAMES.join('|')})\\b`, 'i');
const TEST_SCORE_PATTERN = pyRegExp(
  `\\b(?:${TEST_NAMES.join('|')})\\b` +
    '\\s*[:\\-–]?\\s*(?:score\\s*[:\\-–]?\\s*)?(?:N|Level\\s*)?(\\d+(?:[.,]\\d+)?)',
  'i',
);
const TEST_CANONICAL: ReadonlyMap<string, string> = new Map(
  TEST_NAMES.map((name) => [name.toLowerCase(), name]),
);
export const MAX_LIST_ITEMS = 200;

export interface LanguageEntryData {
  text: string;
  start: number;
  end: number;
  name: string;
  proficiencyRaw: string | null;
  cefr: string | null;
  testName: string | null;
  testScore: string | null;
}

export function parseLanguages(
  sectionText: string,
  offset: number,
): LanguageEntryData[] {
  const entries: LanguageEntryData[] = [];
  for (const line of iterContentLines(sectionText, offset).slice(
    0,
    MAX_LIST_ITEMS,
  )) {
    const split = LANGUAGE_NAME_SPLIT.exec(line.text);
    const name = pyStrip(split ? line.text.slice(0, split.index) : line.text);
    const remainder = split
      ? line.text.slice(split.index + split[0].length)
      : '';
    const proficiency =
      pyStrip(pyStrip(remainder).replace(/\)+$/u, '')) || null;
    if (!name) continue;
    let cefr: string | null = null;
    const cefrMatch = CEFR_PATTERN.exec(line.text);
    if (cefrMatch) cefr = cefrMatch[1];
    else if (NATIVE_PATTERN.test(line.text)) cefr = 'NATIVE';
    let testName: string | null = null;
    let testScore: string | null = null;
    const testMatch = TEST_PATTERN.exec(line.text);
    if (testMatch) {
      testName = TEST_CANONICAL.get(testMatch[1].toLowerCase()) as string;
      const scoreMatch = TEST_SCORE_PATTERN.exec(line.text);
      if (scoreMatch) testScore = scoreMatch[1];
    }
    entries.push({
      text: line.text,
      start: line.start,
      end: line.end,
      name,
      proficiencyRaw: proficiency,
      cefr,
      testName,
      testScore,
    });
  }
  return entries;
}

// --------------------------------------------------------------------------- //
// Skills
// --------------------------------------------------------------------------- //

const SKILL_SEPARATORS = ',;|•·●▪◦';
export const MAX_SKILL_LENGTH = 60;

export interface SkillListEntry {
  name: string;
  start: number;
  end: number;
}

export function parseSkillList(
  sectionText: string,
  offset: number,
): SkillListEntry[] {
  const results: SkillListEntry[] = [];
  const seen = new Set<string>();
  for (const line of iterContentLines(sectionText, offset)) {
    let body = line.text;
    let base = line.start;
    const heading = body.indexOf(':');
    if (
      heading > 0 &&
      codePointLength(body.slice(0, heading)) <= 40 &&
      !body.slice(0, heading).includes(',') &&
      !body.includes('://')
    ) {
      // "Languages: Python, Go" - the prefix is a group heading, not a skill.
      base += heading + 1;
      body = body.slice(heading + 1);
    }
    for (const [token, tokenStart] of splitTokens(body)) {
      const stripped = stripChars(token, ' \t-–—*');
      if (!stripped || codePointLength(stripped) > MAX_SKILL_LENGTH) continue;
      const key = pyCasefold(stripped);
      if (seen.has(key)) continue;
      seen.add(key);
      const start = base + tokenStart + token.indexOf(stripped);
      results.push({ name: stripped, start, end: start + stripped.length });
    }
  }
  return results.slice(0, MAX_LIST_ITEMS);
}

function splitTokens(value: string): Array<[token: string, start: number]> {
  const tokens: Array<[string, number]> = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '(' || character === '[') depth += 1;
    else if (character === ')' || character === ']')
      depth = Math.max(0, depth - 1);
    else if (SKILL_SEPARATORS.includes(character) && depth === 0) {
      tokens.push([value.slice(start, index), start]);
      start = index + 1;
    }
  }
  tokens.push([value.slice(start), start]);
  return tokens;
}

// --------------------------------------------------------------------------- //
// Additional sections
// --------------------------------------------------------------------------- //

export const ADDITIONAL_CODES: ReadonlySet<string> = new Set([
  'awards',
  'publications',
  'volunteering',
  'memberships',
  'extracurriculars',
  'interests',
  'references',
  'other',
]);
export const MAX_ITEM_TEXT = 1000;

export interface AdditionalItemData {
  text: string;
  start: number;
  end: number;
  rawDateRange: string | null;
}

export interface AdditionalData {
  code: string;
  heading: string | null;
  items: AdditionalItemData[];
}

/** Section exposing code/title/text/start (absolute offset of `text`). */
export interface RuleSection {
  code: string;
  title: string | null;
  text: string;
  start: number;
}

export function parseAdditional(
  sections: readonly RuleSection[],
): AdditionalData[] {
  const candidates = sections.filter((section) =>
    ADDITIONAL_CODES.has(section.code),
  );
  // A resume without any heading is one "other" section: not an extra block.
  if (
    sections.length === 1 &&
    candidates.length > 0 &&
    candidates[0].code === 'other'
  )
    return [];
  const results: AdditionalData[] = [];
  for (const section of candidates) {
    const items: AdditionalItemData[] = [];
    for (const line of iterContentLines(section.text, section.start).slice(
      0,
      MAX_LIST_ITEMS,
    )) {
      const text = truncateCodePoints(line.text, MAX_ITEM_TEXT);
      const ranges = findDateRanges(text);
      items.push({
        text,
        start: line.start,
        end: line.start + text.length,
        rawDateRange: ranges.length ? ranges[0].rawText : null,
      });
    }
    if (items.length)
      results.push({ code: section.code, heading: section.title, items });
  }
  return results;
}

// --------------------------------------------------------------------------- //
// Sensitive (labelled lines only)
// --------------------------------------------------------------------------- //

const SENSITIVE_LABELS: ReadonlyArray<readonly [SensitiveKey, string]> = [
  ['dateOfBirth', 'ngày\\s+sinh|sinh\\s+ngày|date\\s+of\\s+birth|dob'],
  ['gender', 'giới\\s+tính|gender'],
  ['maritalStatus', 'tình\\s+trạng\\s+hôn\\s+nhân|marital\\s+status'],
  ['nationality', 'quốc\\s+tịch|nationality'],
];

export type SensitiveKey =
  'dateOfBirth' | 'gender' | 'maritalStatus' | 'nationality';

// Python MULTILINE `$` only treats "\n" as a line end and `.` only excludes
// "\n", so both are spelled out instead of relying on JS flags.
const SENSITIVE_PATTERNS: ReadonlyArray<readonly [SensitiveKey, RegExp]> =
  SENSITIVE_LABELS.map(([key, labels]) => [
    key,
    pyRegExp(
      `(?<!\\w)(?:${labels})\\s*[:\\-–]\\s*(?<value>[^\\n]+?)(?=\\s*[|•·]\\s*|\\s*(?:\\n|$))`,
      'di',
    ),
  ]);

export interface SensitiveValue {
  value: string;
  start: number;
  end: number;
}

export function extractSensitive(
  headerText: string,
  offset: number,
): Partial<Record<SensitiveKey, SensitiveValue>> {
  const found: Partial<Record<SensitiveKey, SensitiveValue>> = {};
  for (const [key, pattern] of SENSITIVE_PATTERNS) {
    const match = pattern.exec(headerText);
    if (match === null) continue;
    const groups = match.groups as Record<string, string>;
    const value = pyStrip(groups.value);
    if (!value || codePointLength(value) > 100) continue;
    const indices = (match.indices as RegExpIndicesArray).groups as Record<
      string,
      [number, number]
    >;
    const start = offset + indices.value[0];
    found[key] = { value, start, end: start + value.length };
  }
  return found;
}

// --------------------------------------------------------------------------- //
// Dates
// --------------------------------------------------------------------------- //

/** Precision of the start and end tokens of a raw date range. */
export function rangePrecisions(
  rawDateRange: string | null | undefined,
): [start: DatePrecisionCode | null, end: DatePrecisionCode | null] {
  if (!rawDateRange) return [null, null];
  const parsed = parseDateRange(rawDateRange);
  if (parsed === null) return [null, null];
  return [
    dateTokenPrecision(parsed.rawStart),
    dateTokenPrecision(parsed.rawEnd),
  ];
}

/** (rawDateRange, startPrecision, endPrecision) of an education block. */
export function educationDateInfo(
  blockText: string,
): [
  raw: string | null,
  start: DatePrecisionCode | null,
  end: DatePrecisionCode | null,
] {
  for (const line of splitLines(blockText)) {
    const parsed = parseDateRange(line);
    if (parsed !== null)
      return [
        parsed.rawText,
        dateTokenPrecision(parsed.rawStart),
        dateTokenPrecision(parsed.rawEnd),
      ];
  }
  const match = findGraduation(blockText);
  if (match !== null) return [match.text, null, dateTokenPrecision(match.date)];
  return [null, null, null];
}

// --------------------------------------------------------------------------- //
// Derived values
// --------------------------------------------------------------------------- //

function monthLabel(index: number): string {
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Experience fields `derive` reads. */
export interface DeriveExperience {
  startDate: IsoDate;
  endDate: IsoDate | null;
  isCurrent: boolean;
  experienceMonths: number;
}

export interface DeriveEducation {
  degreeLevel?: DegreeLevel | string | null;
}

function experienceIntervals(
  experiences: readonly DeriveExperience[],
  referenceDate: IsoDate,
): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];
  for (const item of experiences) {
    let end = item.isCurrent ? referenceDate : item.endDate;
    if (end !== null && end > referenceDate) end = referenceDate;
    if (end === null || end < item.startDate) continue;
    intervals.push([monthIndex(item.startDate), monthIndex(end)]);
  }
  return intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/**
 * Formulas of docs/SCORING_FORMULAS.md.
 *
 * `uniqueMonths` comes from calculateUniqueExperienceMonths so both stay
 * identical.
 */
export function derive(
  experiences: readonly DeriveExperience[],
  educations: readonly DeriveEducation[],
  referenceDate: IsoDate,
  uniqueMonths: number,
): ResumeProfileDerived {
  const intervals = experienceIntervals(experiences, referenceDate);
  let overlapping = false;
  const gaps: ResumeProfileCareerGap[] = [];
  if (intervals.length) {
    let currentEnd = intervals[0][1];
    for (const [start, end] of intervals.slice(1)) {
      if (start <= currentEnd) overlapping = true;
      if (start <= currentEnd + 1) {
        currentEnd = Math.max(currentEnd, end);
        continue;
      }
      const gapMonths = start - currentEnd - 1;
      if (gapMonths >= CAREER_GAP_MIN_MONTHS) {
        gaps.push({
          from: monthLabel(currentEnd + 1),
          to: monthLabel(start - 1),
          months: gapMonths,
        });
      }
      currentEnd = end;
    }
  }

  let highest: DegreeLevel | null = null;
  for (const item of educations) {
    const level = item.degreeLevel;
    if (!isDegreeLevel(level)) continue;
    if (highest === null || DEGREE_RANK[level] > DEGREE_RANK[highest])
      highest = level;
  }

  const starts = experiences
    .map((item) => item.startDate)
    .filter((value) => value);
  const ends: IsoDate[] = [];
  for (const item of experiences) {
    const end = item.isCurrent ? referenceDate : item.endDate;
    if (end !== null) ends.push(end < referenceDate ? end : referenceDate);
  }

  return {
    referenceDate,
    totalExperienceMonthsSummed: experiences.reduce(
      (sum, item) => sum + item.experienceMonths,
      0,
    ),
    totalExperienceMonthsUnique: uniqueMonths,
    hasOverlappingExperiences: overlapping,
    careerGaps: gaps,
    highestDegreeLevel: highest,
    earliestExperienceStart: starts.length ? starts.reduce(minIso) : null,
    latestExperienceEnd: ends.length ? ends.reduce(maxIso) : null,
  };
}

const minIso = (a: IsoDate, b: IsoDate) => (b < a ? b : a);
const maxIso = (a: IsoDate, b: IsoDate) => (b > a ? b : a);

// --------------------------------------------------------------------------- //
// Rule fallbacks for LLM-extracted sections
// --------------------------------------------------------------------------- //

export interface HeaderGuess {
  fullName: string;
  start: number;
  end: number;
}

/** First non-empty header line when it is <= 6 words with no digit or '@'. */
export function guessFullName(
  headerText: string,
  offset: number,
): HeaderGuess | null {
  for (const line of iterContentLines(headerText, offset)) {
    const words = pyStrip(line.text)
      .split(SPACE_RUN)
      .filter((word) => word);
    if (words.length <= 6 && !/[\d@]/u.test(line.text))
      return { fullName: line.text, start: line.start, end: line.end };
    return null;
  }
  return null;
}

export interface BlockData {
  text: string;
  start: number;
  end: number;
  firstLine: string;
}

const BLOCK_PATTERN = pyRegExp('(?:[^\\n]+(?:\\n(?!\\s*\\n)[^\\n]*)*)', 'g');

/** Blank-line separated blocks with absolute offsets. */
export function splitBlocks(sectionText: string, offset: number): BlockData[] {
  const blocks: BlockData[] = [];
  for (const match of sectionText.matchAll(BLOCK_PATTERN)) {
    const raw = match[0];
    const stripped = pyStrip(raw);
    if (!stripped) continue;
    const lead = raw.length - pyLstrip(raw).length;
    const start = offset + match.index + lead;
    const firstLine = pyStrip(splitLines(stripped)[0]);
    blocks.push({
      text: stripped,
      start,
      end: start + stripped.length,
      firstLine: pyStrip(firstLine.replace(BULLET_PREFIX, '')),
    });
  }
  return blocks;
}

const TRAILING_DATE = pyRegExp(
  `[\\s,(\\-–|]*\\(?(?<date>${DATE_TOKEN_PATTERN})\\)?\\s*$`,
  'i',
);
const SCORE_PATTERN = pyRegExp(
  '(?:\\bscore\\b|\\bđiểm\\b)\\s*[:\\-–]?\\s*(\\d+(?:[.,]\\d+)?(?:\\s*/\\s*\\d+)?)',
  'i',
);
const TRAILING_DATE_STRIP = ' \t,-–|(';

export interface TrailingDate {
  name: string;
  raw: string | null;
  iso: IsoDate | null;
  precision: DatePrecisionCode | null;
}

/** A line without a trailing date, plus that date raw, ISO and precision. */
export function splitTrailingDate(line: string): TrailingDate {
  const stripped = pyStrip(line);
  const ranges = findDateRanges(stripped);
  const lastRange = ranges.length ? ranges[ranges.length - 1] : null;
  if (lastRange && stripped.endsWith(lastRange.rawText)) {
    const name = stripped.slice(0, lastRange.spanStart);
    return {
      name: stripChars(name, TRAILING_DATE_STRIP) || stripped,
      raw: lastRange.rawText,
      iso: null,
      precision: null,
    };
  }
  const match = TRAILING_DATE.exec(stripped);
  if (match === null)
    return { name: stripped, raw: null, iso: null, precision: null };
  const raw = (match.groups as Record<string, string>).date;
  let iso: IsoDate | null = null;
  try {
    iso = parseDateToken(raw, false);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  const name = stripChars(stripped.slice(0, match.index), TRAILING_DATE_STRIP);
  return {
    name: name || stripped,
    raw,
    iso,
    precision: dateTokenPrecision(raw),
  };
}

/** (issueDateRaw, issueDate, precision, score) found in a certification block. */
export function certificationExtras(
  text: string,
): [
  issueDateRaw: string | null,
  issueDate: IsoDate | null,
  precision: DatePrecisionCode | null,
  score: string | null,
] {
  let raw: string | null = null;
  let iso: IsoDate | null = null;
  let precision: DatePrecisionCode | null = null;
  const lines = splitLines(text).filter((line) => pyStrip(line));
  for (const line of lines.reverse()) {
    const parsed = splitTrailingDate(line);
    if (parsed.raw) {
      raw = parsed.raw;
      iso = parsed.iso;
      precision = parsed.precision;
      break;
    }
  }
  const scoreMatch = SCORE_PATTERN.exec(text);
  return [raw, iso, precision, scoreMatch ? pyStrip(scoreMatch[1]) : null];
}

/** Python `source.rfind(char, 0, end)`. */
function rfind(source: string, char: string, end: number): number {
  return end <= 0 ? -1 : source.lastIndexOf(char, end - 1);
}

/**
 * The date line of an entry plus the non-bullet lines directly around it.
 *
 * Used only for keyword hints (employment type); at most two lines above and
 * one line below, none of them bullets or long prose.
 */
export function entryHeadText(
  source: string,
  spanStart: number | null,
  spanEnd: number | null,
): string | null {
  if (spanStart === null || spanEnd === null) return null;
  const lineStart = rfind(source, '\n', spanStart) + 1;
  const foundEnd = source.indexOf('\n', spanEnd);
  const lineEnd = foundEnd === -1 ? source.length : foundEnd;
  const parts = [source.slice(lineStart, lineEnd)];

  const usable = (line: string): boolean => {
    const stripped = pyStrip(line);
    return (
      !!stripped &&
      codePointLength(stripped) <= 120 &&
      !BULLET_PREFIX.test(stripped.slice(0, 1))
    );
  };

  let cursor = lineStart;
  for (let step = 0; step < 2; step += 1) {
    if (cursor <= 0) break;
    const previousStart = rfind(source, '\n', cursor - 1) + 1;
    const previous = source.slice(previousStart, cursor - 1);
    if (!usable(previous)) break;
    parts.unshift(previous);
    cursor = previousStart;
  }
  if (lineEnd < source.length) {
    const nextEnd = source.indexOf('\n', lineEnd + 1);
    const nextLine = source.slice(
      lineEnd + 1,
      nextEnd === -1 ? source.length : nextEnd,
    );
    if (usable(nextLine)) parts.push(nextLine);
  }
  return parts.join('\n');
}
