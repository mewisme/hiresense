/**
 * Port of apps/ai parsers/resume_education.py. Dates are ISO strings; source
 * offsets are UTF-16 indices into the text passed in (see
 * source-text.util.ts).
 */
import {
  DATE_TOKEN_PATTERN,
  parseDateRange,
  parseDateToken,
  type IsoDate,
  type ParsedDateRange,
} from './resume-date';
import { locateSections, type LocatedSection } from './resume-sections';
import {
  codePointLength,
  collapseSpaces,
  normalizeParserText,
  pyRegExp,
  pyLstrip,
  pyRstrip,
  pyStrip,
  splitLines,
  stripChars,
  truncateCodePoints,
} from './source-text.util';

export const INSTITUTION_KEYWORDS: readonly string[] = [
  'university',
  'college',
  'institute',
  'academy',
  'school',
  'polytechnic',
  'université',
  'đại học',
  'cao đẳng',
  'học viện',
  'trường',
];
export const DEGREE_KEYWORDS: readonly string[] = [
  'bachelor',
  'master',
  'doctor',
  'phd',
  'b.sc',
  'bsc',
  'b.s.',
  'bs',
  'b.a.',
  'ba',
  'm.sc',
  'msc',
  'm.s.',
  'ms',
  'mba',
  'associate',
  'diploma',
  'high school',
  'cử nhân',
  'thạc sĩ',
  'tiến sĩ',
  'kỹ sư',
  'cao đẳng',
  'trung học',
];

/** Source; the date group is named `date`. Compile with `pyRegExp(..., 'di')`. */
export const GRADUATION_SOURCE = `(?:graduated|graduation|expected graduation|expected|tốt nghiệp|dự kiến tốt nghiệp)\\s*:?\\s*(?<date>${DATE_TOKEN_PATTERN})`;
const GRADUATION_PATTERN = pyRegExp(GRADUATION_SOURCE, 'di');
const DATE_TOKEN_FULL = pyRegExp(`^${DATE_TOKEN_PATTERN}$`, 'i');
const IDENTITY_SPLIT = pyRegExp('\\s*[|·•]\\s*|\\s+@\\s+|\\s+-\\s+', 'i');
const BULLET_START = pyRegExp('^[•●▪◦‣\\-–—*]');
const BULLET_PREFIX = pyRegExp('^[\\s•●▪◦‣\\-–—*]+');
const VALUE_STRIP = ' \t-|,@.·•*';
const MAX_EDUCATIONS = 30;
const MAX_DESCRIPTION = 4000;

export interface GraduationMatch {
  /** Whole matched text, e.g. "Graduated: 2020". */
  text: string;
  /** Matched date token. */
  date: string;
  start: number;
  end: number;
}

/** First graduation phrase in `text` (Python `GRADUATION_PATTERN.search`). */
export function findGraduation(text: string): GraduationMatch | null {
  const match = new RegExp(GRADUATION_PATTERN.source, 'diu').exec(text);
  if (!match) return null;
  return {
    text: match[0],
    date: (match.groups as Record<string, string>).date,
    start: match.index,
    end: match.index + match[0].length,
  };
}

export interface EducationDateMarker {
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  spanStart: number;
  spanEnd: number;
}

export interface EducationBlock {
  start: number;
  end: number;
  markerIndex: number;
  marker: EducationDateMarker;
}

export function partitionEducationBlocks(
  lines: string[],
  markers: Array<[number, EducationDateMarker]>,
): EducationBlock[] {
  const blocks: EducationBlock[] = [];
  const dates = new Map(markers);
  let start = 0;
  let current: [number, EducationDateMarker] | null = null;
  let hasInstitution = false;
  let hasDegree = false;
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const marker = dates.get(index);
    let value = pyStrip(rawLine);
    if (marker !== undefined) {
      if (current !== null) {
        blocks.push({
          start,
          end: index,
          markerIndex: current[0],
          marker: current[1],
        });
        start = index;
        hasInstitution = false;
        hasDegree = false;
      }
      current = [index, marker];
      value = pyStrip(
        `${rawLine.slice(0, marker.spanStart)} ${rawLine.slice(marker.spanEnd)}`,
      );
    } else if (!value || isDescriptionLine(value)) {
      continue;
    }
    const fragments = splitIdentity(value);
    const institution = fragments.some((part) => looksLikeInstitution(part));
    const degree = fragments.some((part) => looksLikeDegree(part));
    if (
      marker === undefined &&
      current !== null &&
      ((institution && hasInstitution) || (degree && hasDegree))
    ) {
      blocks.push({
        start,
        end: index,
        markerIndex: current[0],
        marker: current[1],
      });
      start = index;
      current = null;
      hasInstitution = false;
      hasDegree = false;
    }
    hasInstitution = hasInstitution || institution;
    hasDegree = hasDegree || degree;
  }
  if (current !== null)
    blocks.push({
      start,
      end: lines.length,
      markerIndex: current[0],
      marker: current[1],
    });
  return blocks;
}

export interface ParsedEducation {
  institutionName: string | null;
  degree: string | null;
  fieldOfStudy: string | null;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  description: string | null;
  ordinal: number;
  confidence: number;
  /**
   * Absolute source offsets of the entry's lines; null when the record did
   * not come from this source's text.
   */
  blockStart: number | null;
  blockEnd: number | null;
}

export interface EducationExtractionResult {
  educations: ParsedEducation[];
  warnings: string[];
}

export function extractResumeEducations(
  text: string,
): EducationExtractionResult {
  const sections = locateEducationSections(text);
  if (!sections.length)
    return { educations: [], warnings: ['EDUCATION_SECTION_NOT_FOUND'] };

  const educations: ParsedEducation[] = [];
  const warnings: string[] = [];
  let foundMarker = false;
  let blockNumber = 0;

  for (const [section, offsets] of sections) {
    const markers: Array<[number, EducationDateMarker]> = [];
    section.forEach((line, index) => {
      const marker = parseEducationDate(line);
      if (marker) markers.push([index, marker]);
    });
    if (!markers.length) continue;
    foundMarker = true;

    for (const block of partitionEducationBlocks(section, markers)) {
      blockNumber += 1;
      const { markerIndex, marker, start: blockStart, end: blockEnd } = block;

      const [institution, degree, field] = extractIdentity(
        section,
        blockStart,
        blockEnd,
        markerIndex,
        marker,
      );
      const description = extractDescription(
        section,
        blockStart,
        blockEnd,
        markerIndex,
      );

      if (!institution && !degree && !field)
        warnings.push(`EDUCATION_${blockNumber}_IDENTITY_NOT_FOUND`);
      else if (!institution)
        warnings.push(`EDUCATION_${blockNumber}_INSTITUTION_NOT_FOUND`);

      const occupied: number[] = [];
      for (let row = blockStart; row < blockEnd; row += 1)
        if (pyStrip(section[row])) occupied.push(row);
      const first = occupied[0];
      const last = occupied[occupied.length - 1];
      educations.push({
        institutionName: institution,
        degree,
        fieldOfStudy: field,
        startDate: marker.startDate,
        endDate: marker.endDate,
        description,
        ordinal: educations.length,
        confidence: calculateConfidence(institution, degree, field),
        blockStart:
          offsets[first] +
          section[first].length -
          pyLstrip(section[first]).length,
        blockEnd: offsets[last] + pyRstrip(section[last]).length,
      });
    }
  }

  if (!foundMarker)
    return { educations: [], warnings: ['EDUCATION_DATE_NOT_FOUND'] };

  return { educations: educations.slice(0, MAX_EDUCATIONS), warnings };
}

/** Every education section's lines plus each line's absolute offset. */
export function locateEducationSections(text: string): LocatedSection[] {
  return locateSections(text, 'education');
}

/**
 * Parse one quoted education block; null unless it is exactly one entry.
 *
 * Dated blocks reuse the section partitioner and must yield one block.
 * Undated blocks are valid when a single entry's identity can be read.
 */
export function parseEducationEvidenceBlock(
  text: string,
  options: { full?: boolean } = {},
): ParsedEducation | null {
  const full = options.full ?? false;
  const lines = splitLines(text);
  const markers: Array<[number, EducationDateMarker]> = [];
  lines.forEach((line, index) => {
    const marker = parseEducationDate(line);
    if (marker) markers.push([index, marker]);
  });

  let markerIndex: number | null = null;
  let marker: EducationDateMarker | null = null;
  let start = 0;
  let end = lines.length;
  if (markers.length) {
    const blocks = partitionEducationBlocks(lines, markers);
    if (blocks.length !== 1) return null;
    ({ markerIndex, marker, start, end } = blocks[0]);
  }

  const [institution, degree, field] = extractIdentity(
    lines,
    start,
    end,
    markerIndex,
    marker,
  );
  if (!institution && !degree && !field) return null;
  return {
    institutionName: institution,
    degree,
    fieldOfStudy: field,
    startDate: marker ? marker.startDate : null,
    endDate: marker ? marker.endDate : null,
    description: extractDescription(lines, start, end, markerIndex, full),
    ordinal: 0,
    confidence: calculateConfidence(institution, degree, field),
    blockStart: null,
    blockEnd: null,
  };
}

export function parseEducationDate(line: string): EducationDateMarker | null {
  const dateRange = parseDateRange(line);
  if (dateRange) return fromDateRange(dateRange);

  const graduation = findGraduation(line);
  if (graduation) {
    let endDate: IsoDate;
    try {
      endDate = parseDateToken(graduation.date, true);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
    return {
      startDate: null,
      endDate,
      spanStart: graduation.start,
      spanEnd: graduation.end,
    };
  }

  const stripped = pyStrip(line);
  if (!DATE_TOKEN_FULL.test(stripped)) return null;

  let endDate: IsoDate;
  try {
    endDate = parseDateToken(stripped, true);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  return { startDate: null, endDate, spanStart: 0, spanEnd: line.length };
}

export function fromDateRange(value: ParsedDateRange): EducationDateMarker {
  return {
    startDate: value.startDate,
    endDate: value.endDate,
    spanStart: value.spanStart,
    spanEnd: value.spanEnd,
  };
}

export function extractIdentity(
  lines: string[],
  start: number,
  end: number,
  markerIndex: number | null,
  marker: EducationDateMarker | null,
): [institution: string | null, degree: string | null, field: string | null] {
  const candidates: string[] = [];
  if (markerIndex !== null && marker !== null) {
    const markerLine = lines[markerIndex];
    const inline = cleanValue(
      `${markerLine.slice(0, marker.spanStart)} ${markerLine.slice(marker.spanEnd)}`,
    );
    if (inline) candidates.push(...splitIdentity(inline));
  }

  for (let index = start; index < end; index += 1) {
    if (index === markerIndex) continue;
    const raw = pyStrip(lines[index]);
    const value = cleanValue(raw);
    if (!value || isDescriptionLine(raw) || parseEducationDate(value)) continue;
    candidates.push(...splitIdentity(value));
  }

  const institution =
    candidates.find((value) => looksLikeInstitution(value)) ?? null;
  const degreeLine = candidates.find((value) => looksLikeDegree(value)) ?? null;
  const [degree, parsedField] = degreeLine
    ? parseDegreeField(degreeLine)
    : [null, null];
  let field = parsedField;

  if (!field) {
    const fieldCandidate =
      candidates.find(
        (value) =>
          value !== institution &&
          value !== degreeLine &&
          !looksLikeInstitution(value) &&
          !looksLikeDegree(value) &&
          codePointLength(value) <= 120,
      ) ?? null;
    field = normalizeFieldCandidate(fieldCandidate);
  }

  return [institution, degree, field];
}

const DEGREE_PREFIXES: readonly string[] = [
  'bachelor(?:\\s+of\\s+(?:science|arts|engineering))?',
  'master(?:\\s+of\\s+(?:science|arts|engineering))?',
  'doctor(?:\\s+of\\s+philosophy)?',
  'ph\\.?d\\.?',
  'b\\.?\\s?sc\\.?',
  'b\\.?\\s?s\\.?',
  'b\\.?\\s?a\\.?',
  'm\\.?\\s?sc\\.?',
  'm\\.?\\s?s\\.?',
  'mba',
  'associate(?:\\s+degree)?',
  'diploma',
  'cử nhân',
  'thạc sĩ',
  'tiến sĩ',
  'kỹ sư',
];
const DEGREE_PREFIX_PATTERNS = DEGREE_PREFIXES.map((prefix) =>
  pyRegExp(`^(${prefix})(?:\\s+of)?\\s*(.*)$`, 'is'),
);
const IN_SEPARATOR = pyRegExp('\\s+(?:in)\\s+', 'i');
const MAJOR_SEPARATOR = pyRegExp(
  '\\s*(?:-|–|—|,)?\\s*chuyên\\s+ngành\\s*:?\\s*',
  'i',
);
const FIELD_PREFIX = pyRegExp('^chuyên\\s+ngành\\s*:?\\s*(.+)$', 'i');

export function parseDegreeField(
  value: string,
): [degree: string | null, field: string | null] {
  const cleaned = cleanValue(value);
  if (!cleaned) return [null, null];

  let match = IN_SEPARATOR.exec(cleaned);
  if (match)
    return [
      cleanValue(cleaned.slice(0, match.index)),
      cleanValue(cleaned.slice(match.index + match[0].length)),
    ];

  match = MAJOR_SEPARATOR.exec(cleaned);
  if (match)
    return [
      cleanValue(cleaned.slice(0, match.index)),
      cleanValue(cleaned.slice(match.index + match[0].length)),
    ];

  for (const pattern of DEGREE_PREFIX_PATTERNS) {
    match = pattern.exec(cleaned);
    if (match) {
      const degree = cleanValue(match[1]);
      const field = cleanValue(match[2]) || null;
      return [degree, field];
    }
  }

  return [cleaned, null];
}

export function splitIdentity(value: string): string[] {
  return value
    .split(IDENTITY_SPLIT)
    .map((part) => cleanValue(part))
    .filter((part) => part);
}

export function normalizeFieldCandidate(value: string | null): string | null {
  if (!value) return null;
  const match = FIELD_PREFIX.exec(value);
  return match ? cleanValue(match[1]) : value;
}

export function extractDescription(
  lines: string[],
  start: number,
  end: number,
  markerIndex: number | null,
  full = false,
): string | null {
  const values: string[] = [];

  for (let index = start; index < end; index += 1) {
    if (index === markerIndex) continue;

    const value = full ? lines[index] : pyStrip(lines[index]);
    if (!pyStrip(value) || !isDescriptionLine(pyStrip(value))) continue;

    let cleaned = value.replace(BULLET_PREFIX, '');
    if (!full) cleaned = pyStrip(cleaned);
    if (cleaned) values.push(cleaned);
  }

  if (!values.length) return null;
  const text = values.join('\n');
  return full ? text : truncateCodePoints(text, MAX_DESCRIPTION);
}

const DESCRIPTION_PREFIXES: readonly string[] = [
  'gpa',
  'grade',
  'honor',
  'honour',
  'coursework',
  'relevant coursework',
  'classification',
  'xếp loại',
  'điểm',
  'gpa:',
];

export function isDescriptionLine(value: string): boolean {
  const normalized = normalizeText(value);
  if (BULLET_START.test(value)) return true;
  return DESCRIPTION_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function looksLikeInstitution(value: string): boolean {
  const normalized = normalizeText(value);
  return INSTITUTION_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

const DEGREE_KEYWORD_PATTERNS = DEGREE_KEYWORDS.map((keyword) =>
  pyRegExp(`^${keyword.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?!\\w)`),
);

export function looksLikeDegree(value: string): boolean {
  const normalized = normalizeText(value);
  return DEGREE_KEYWORD_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function calculateConfidence(
  institution: string | null,
  degree: string | null,
  field: string | null,
): number {
  if (institution && degree && field) return 0.95;
  if (institution && degree) return 0.9;
  if (institution) return 0.8;
  if (degree || field) return 0.75;
  return 0.65;
}

export function cleanValue(value: string): string {
  return stripChars(collapseSpaces(value), VALUE_STRIP);
}

export function normalizeText(value: string): string {
  return collapseSpaces(normalizeParserText(value));
}
