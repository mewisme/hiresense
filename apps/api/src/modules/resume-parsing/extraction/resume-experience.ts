/**
 * Port of apps/ai parsers/resume_experience.py. Dates are ISO strings; source
 * offsets are UTF-16 indices into the text passed in (see
 * source-text.util.ts).
 */
import {
  hasDateRange,
  monthIndex,
  parseDateRange,
  type IsoDate,
  type ParsedDateRange,
} from './resume-date';
import {
  locateSections,
  recognizeResumeHeading,
  type LocatedSection,
} from './resume-sections';
import {
  codePointLength,
  collapseSpaces,
  normalizeParserText,
  pyRegExp,
  pyStrip,
  stripChars,
  truncateCodePoints,
} from './source-text.util';

export const JOB_TITLE_KEYWORDS: readonly string[] = [
  'engineer',
  'developer',
  'intern',
  'manager',
  'lead',
  'architect',
  'analyst',
  'consultant',
  'specialist',
  'designer',
  'administrator',
  'director',
  'officer',
  'scientist',
  'researcher',
  'tester',
  'qa',
  'devops',
  'backend',
  'frontend',
  'full stack',
  'fullstack',
  'software',
  'kỹ sư',
  'lập trình',
  'thực tập',
  'quản lý',
  'trưởng',
  'chuyên viên',
];

export interface ParsedExperience {
  companyName: string | null;
  jobTitle: string | null;
  startDate: IsoDate;
  endDate: IsoDate | null;
  isCurrent: boolean;
  description: string | null;
  responsibilities: string[];
  rawDateRange: string;
  experienceMonths: number;
  ordinal: number;
  confidence: number;
  /**
   * Absolute source offsets of the matched date range; null when the record
   * did not come from this source's text.
   */
  dateSpanStart: number | null;
  dateSpanEnd: number | null;
  evidenceStart: number | null;
  evidenceEnd: number | null;
}

export interface ExperienceExtractionResult {
  experiences: ParsedExperience[];
  warnings: string[];
}

const BULLET_START = pyRegExp('^[•●▪◦‣\\-–—*]');
const BULLET_PREFIX = pyRegExp('^[\\s•●▪◦‣\\-–—*]+');
const IDENTITY_SPLIT = pyRegExp(
  '\\s*[|·•]\\s*|\\s+@\\s+|\\s+at\\s+|\\s+-\\s+',
  'i',
);
const IDENTITY_STRIP = ' \t-|,@';
const MAX_EXPERIENCES = 50;
const MAX_RESPONSIBILITIES = 50;
const MAX_DESCRIPTION = 4000;

export function extractResumeExperiences(
  text: string,
  referenceDate: IsoDate,
): ExperienceExtractionResult {
  const sections = locateExperienceSections(text);
  if (!sections.length)
    return { experiences: [], warnings: ['EXPERIENCE_SECTION_NOT_FOUND'] };

  const warnings: string[] = [];
  const experiences: ParsedExperience[] = [];
  let foundMarker = false;
  let markerNumber = 0;

  for (const [section, offsets] of sections) {
    const markers: Array<[number, ParsedDateRange]> = [];
    section.forEach((line, index) => {
      const dateRange = parseDateRange(line, referenceDate);
      if (dateRange) markers.push([index, dateRange]);
    });
    foundMarker = foundMarker || markers.length > 0;

    markers.forEach(([index, dateRange], position) => {
      markerNumber += 1;
      const previousMarker = position > 0 ? markers[position - 1][0] : -1;
      const nextMarker =
        position + 1 < markers.length
          ? markers[position + 1][0]
          : section.length;

      const [jobTitle, companyName] = extractIdentity(
        section,
        index,
        previousMarker,
        dateRange,
      );

      const responsibilities = extractResponsibilities(
        section,
        index + 1,
        nextMarker,
      );
      const description = responsibilities.length
        ? truncateCodePoints(responsibilities.join('\n'), MAX_DESCRIPTION)
        : null;

      // Future or current-year end dates never extend tenure past the
      // reference date.
      let effectiveEnd: IsoDate | null;
      if (dateRange.isCurrent) effectiveEnd = referenceDate;
      else if (dateRange.endDate !== null)
        effectiveEnd =
          dateRange.endDate < referenceDate ? dateRange.endDate : referenceDate;
      else effectiveEnd = null;
      if (effectiveEnd === null || effectiveEnd < dateRange.startDate) {
        warnings.push(`EXPERIENCE_${markerNumber}_INVALID_DATE_RANGE`);
        return;
      }

      const confidence = calculateConfidence(jobTitle, companyName);
      if (!jobTitle && !companyName)
        warnings.push(`EXPERIENCE_${markerNumber}_IDENTITY_NOT_FOUND`);

      experiences.push({
        companyName,
        jobTitle,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        isCurrent: dateRange.isCurrent,
        description,
        responsibilities,
        rawDateRange: dateRange.rawText,
        experienceMonths: calculateExperienceMonths(
          dateRange.startDate,
          effectiveEnd,
        ),
        ordinal: experiences.length,
        confidence,
        dateSpanStart: offsets[index] + dateRange.spanStart,
        dateSpanEnd: offsets[index] + dateRange.spanEnd,
        evidenceStart: null,
        evidenceEnd: null,
      });
    });
  }

  if (!foundMarker)
    return { experiences: [], warnings: ['EXPERIENCE_DATE_RANGE_NOT_FOUND'] };

  return { experiences: experiences.slice(0, MAX_EXPERIENCES), warnings };
}

/** Every experience section's lines plus each line's absolute offset. */
export function locateExperienceSections(text: string): LocatedSection[] {
  return locateSections(text, 'experience');
}

export function extractIdentity(
  lines: string[],
  markerIndex: number,
  previousMarker: number,
  dateRange: ParsedDateRange,
): [jobTitle: string | null, companyName: string | null] {
  const inlinePrefix = cleanIdentityValue(
    lines[markerIndex].slice(0, dateRange.spanStart),
  );
  let jobTitle: string | null = null;
  let companyName: string | null = null;

  if (inlinePrefix) {
    const inlineParts = splitIdentity(inlinePrefix);
    if (inlineParts.length) {
      [jobTitle, companyName] = assignIdentity(inlineParts);
      if (jobTitle && companyName) return [jobTitle, companyName];

      // Title is on the date line; company is typically on the line right after.
      if (jobTitle && !companyName && markerIndex + 1 < lines.length) {
        const rawNext = pyStrip(lines[markerIndex + 1]);
        if (
          rawNext &&
          !isDescriptionLine(rawNext) &&
          !parseDateRange(rawNext)
        ) {
          const nextParts = splitIdentity(cleanIdentityValue(rawNext));
          if (nextParts.length) {
            companyName = nextParts[0];
            return [jobTitle, companyName];
          }
        }
      }
    }
  }

  const candidates: string[] = [];
  const lowerBound = Math.max(previousMarker + 1, markerIndex - 4);

  for (let index = markerIndex - 1; index >= lowerBound; index -= 1) {
    const rawPrev = pyStrip(lines[index]);
    if (isDescriptionLine(rawPrev)) {
      if (candidates.length) break;
      continue;
    }

    const candidate = cleanIdentityValue(lines[index]);
    if (!candidate) {
      if (candidates.length) break;
      continue;
    }
    if (!isIdentityCandidate(candidate)) continue;

    candidates.push(candidate);
    if (candidates.length === 2) break;
  }

  candidates.reverse();
  const expandedParts: string[] = [];
  for (const candidate of candidates) {
    const parts = splitIdentity(candidate);
    if (parts.length) expandedParts.push(...parts);
    else expandedParts.push(candidate);
  }

  const [candTitle, candCompany] = assignIdentity(expandedParts);
  if (!jobTitle) jobTitle = candTitle;
  if (!companyName) companyName = candCompany;

  if (!companyName && markerIndex + 1 < lines.length) {
    const rawNext = pyStrip(lines[markerIndex + 1]);
    if (rawNext && !isDescriptionLine(rawNext) && !parseDateRange(rawNext)) {
      const nextParts = splitIdentity(cleanIdentityValue(rawNext));
      if (nextParts.length) companyName = nextParts[0];
    }
  }

  return [jobTitle, companyName];
}

export function splitIdentity(value: string): string[] {
  return value
    .split(IDENTITY_SPLIT)
    .map((part) => cleanIdentityValue(part))
    .filter((part) => part);
}

export function assignIdentity(
  parts: string[],
): [jobTitle: string | null, companyName: string | null] {
  if (!parts.length) return [null, null];

  if (parts.length === 1) {
    const value = parts[0];
    return looksLikeJobTitle(value) ? [value, null] : [null, value];
  }

  const first = parts[parts.length - 2];
  const second = parts[parts.length - 1];
  const firstIsTitle = looksLikeJobTitle(first);
  const secondIsTitle = looksLikeJobTitle(second);

  if (firstIsTitle && !secondIsTitle) return [first, second];
  if (secondIsTitle && !firstIsTitle) return [second, first];
  return [first, second];
}

export function extractResponsibilities(
  lines: string[],
  start: number,
  end: number,
): string[] {
  const values: string[] = [];
  for (const line of lines.slice(start, end)) {
    const stripped = pyStrip(line);
    if (!stripped) continue;
    if (isDescriptionLine(stripped)) {
      const value = pyStrip(stripped.replace(BULLET_PREFIX, ''));
      if (value) values.push(value);
    }
  }
  return values.slice(0, MAX_RESPONSIBILITIES);
}

export function isDescriptionLine(value: string): boolean {
  if (BULLET_START.test(value)) return true;
  const length = codePointLength(value);
  if (length >= 80) return true;
  return length >= 40 && (value.endsWith('.') || value.endsWith(';'));
}

export function isIdentityCandidate(value: string): boolean {
  if (codePointLength(value) > 120) return false;
  if (BULLET_START.test(value)) return false;
  if (hasDateRange(value)) return false;
  return recognizeResumeHeading(value) === null;
}

export function looksLikeJobTitle(value: string): boolean {
  const normalized = normalizeText(value);
  return JOB_TITLE_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

/** Inclusive months between two ISO dates; never negative. */
export function calculateExperienceMonths(
  start: IsoDate,
  end: IsoDate,
): number {
  return Math.max(0, monthIndex(end) - monthIndex(start) + 1);
}

export function calculateConfidence(
  jobTitle: string | null,
  companyName: string | null,
): number {
  if (jobTitle && companyName) return 0.95;
  if (jobTitle || companyName) return 0.85;
  return 0.75;
}

export function cleanIdentityValue(value: string): string {
  return stripChars(collapseSpaces(value), IDENTITY_STRIP);
}

export function normalizeText(value: string): string {
  return collapseSpaces(normalizeParserText(value));
}
