/**
 * Source grounding of model output against the original resume text
 * (port of apps/ai `api/resume_intelligence.py`).
 *
 * Every offset in this module is a UTF-16 index into the exact source string;
 * model-supplied offsets are Unicode code points and are converted once at the
 * boundary. Code-point offsets only reappear in the serialized response.
 */
import type {
  ResumeIntelligenceEducation,
  ResumeIntelligenceExperience,
  ResumeIntelligenceSection,
  ResumeIntelligenceSkill,
  ResumeIntelligenceV2Response,
} from '@hiresense/types';
import {
  isNegatedMatch,
  normalizeMatchText,
  type SkillDictionaryMatch,
} from '../../skills/skill-dictionary-matcher';
import { countDateRanges, parseDateRange } from './resume-date';
import {
  parseEducationEvidenceBlock,
  type ParsedEducation,
} from './resume-education';
import {
  calculateConfidence,
  calculateExperienceMonths,
  type ParsedExperience,
} from './resume-experience';
import {
  degreeLevelFor,
  educationDateInfo,
  employmentTypeFor,
  entryHeadText,
  rangePrecisions,
} from './resume-profile-rules';
import {
  calculateUniqueExperienceMonths,
  type ResumeIntelligenceResult,
  type ResumeSection,
} from './resume-rule-intelligence';
import { SECTION_CODES } from './resume-document.schema';
import {
  codePointLength,
  collapseSpaces,
  pyStrip,
  type LayoutQuoteIndex,
  SourceOffsets,
  truncateCodePoints,
} from './source-text.util';

export const UNLABELED_SECTION_CODES: ReadonlySet<string> = new Set([
  'header',
  'other',
]);
export const MAX_LLM_EXPERIENCES = 50;
export const MAX_LLM_EDUCATIONS = 30;
export const WARNING_UNGROUNDED = 'LLM_OUTPUT_UNGROUNDED_DROPPED';
export const WARNING_LLM_FAILED = 'LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED';
export const WARNING_LLM_NOT_READY = 'LLM_NOT_READY_FALLBACK_RULE_BASED';

type Json = Record<string, unknown>;

/** The source plus everything grounding needs about it; built once per run. */
export interface GroundingSource {
  text: string;
  offsets: SourceOffsets;
  referenceDate: string;
  /** Catalog ids the model may reference. */
  skillIds: ReadonlySet<string>;
  /** Whitespace-tolerant lookup; set only for remote PDF extraction. */
  layout?: LayoutQuoteIndex;
}

export function createGroundingSource(
  text: string,
  referenceDate: string,
  skills: readonly { id: string }[],
): GroundingSource {
  return {
    text,
    offsets: new SourceOffsets(text),
    referenceDate,
    skillIds: new Set(skills.map((skill) => skill.id)),
  };
}

/** Anything quotes can be located in: the whole resume or one section. */
export interface QuoteSource {
  text: string;
  offsets: SourceOffsets;
  layout?: LayoutQuoteIndex;
}

export interface Position {
  /** UTF-16 offsets, end exclusive. */
  start: number;
  end: number;
}

/** A canonical section with internal UTF-16 offsets. */
export interface InternalSection {
  code: string;
  title: string | null;
  text: string;
  start: number;
  end: number;
}

export interface IntelligenceBuild {
  response: ResumeIntelligenceV2Response;
  sections: InternalSection[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  llmUsed: boolean;
  /** The validated remote document, present only for the full-document path. */
  apiDocument: Json | null;
}

export function isRecord(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** Python `str.rfind(char, 0, end)`. */
export function rfindBefore(text: string, char: string, end: number): number {
  return end <= 0 ? -1 : text.lastIndexOf(char, end - 1);
}

/**
 * Locate a case-sensitive quote in the source. Supplied offsets (code points)
 * win only when they are in bounds and slice to the quote. Otherwise the quote
 * must occur exactly once: exactly, or, when the source carries a layout
 * index, modulo whitespace runs. No other folding or normalization.
 */
export function locateQuote(
  source: QuoteSource,
  quote: unknown,
  start?: unknown,
  end?: unknown,
): Position | null {
  if (typeof quote !== 'string' || !pyStrip(quote)) return null;
  const { offsets, text } = source;
  if (
    isInt(start) &&
    isInt(end) &&
    0 <= start &&
    start < end &&
    end <= offsets.length
  ) {
    const utf16Start = offsets.toUtf16(start);
    const utf16End = offsets.toUtf16(end);
    if (text.slice(utf16Start, utf16End) === quote)
      return { start: utf16Start, end: utf16End };
  }
  if (source.layout) {
    const hit = source.layout.locate(quote);
    return hit ? { start: hit.start, end: hit.end } : null;
  }
  const first = text.indexOf(quote);
  if (first === -1 || text.indexOf(quote, first + 1) !== -1) return null;
  return { start: first, end: first + quote.length };
}

/**
 * A literal source value; API quotes retain their exact whitespace. With a
 * layout view of the value's block, the result is the matching source slice.
 */
export function literal(
  block: string,
  value: unknown,
  preserve = false,
  layout?: LayoutQuoteIndex,
): string | null {
  if (typeof value !== 'string') return null;
  const result = preserve ? value : pyStrip(value);
  if (pyStrip(result) && block.includes(result)) return result;
  return layout ? (layout.locate(value, false)?.text ?? null) : null;
}

function parseIsoDate(value: unknown): string | null {
  if (!value || typeof value !== 'string') return null;
  const head = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(head)) return null;
  const parsed = new Date(`${head}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().startsWith(head)
    ? head
    : null;
}

/* -------------------------------------------------------------------------- */
/* Skills                                                                      */
/* -------------------------------------------------------------------------- */

export function groundSkillMatches(
  raw: unknown,
  source: GroundingSource,
  ruleMatches: SkillDictionaryMatch[],
): { matches: SkillDictionaryMatch[]; dropped: boolean } {
  if (!Array.isArray(raw)) return { matches: ruleMatches, dropped: true };
  const matches = [...ruleMatches];
  const seen = new Set(matches.map((match) => match.skillId));
  let dropped = false;
  for (const item of raw) {
    if (!isRecord(item)) {
      dropped = true;
      continue;
    }
    const {
      skill_id: skillId,
      matched_text: matchedText,
      evidence_text: evidenceText,
    } = item;
    if (
      typeof skillId !== 'string' ||
      !source.skillIds.has(skillId) ||
      typeof matchedText !== 'string' ||
      !pyStrip(matchedText) ||
      typeof evidenceText !== 'string'
    ) {
      dropped = true;
      continue;
    }
    if (
      !source.layout &&
      (codePointLength(matchedText) > 200 ||
        codePointLength(evidenceText) > 500 ||
        !evidenceText.includes(matchedText))
    ) {
      dropped = true;
      continue;
    }
    const position = locateQuote(
      source,
      evidenceText,
      item.evidence_start,
      item.evidence_end,
    );
    if (position === null) {
      dropped = true;
      continue;
    }
    let storedMatch = matchedText;
    let storedEvidence = evidenceText;
    let matchStart = position.start + evidenceText.indexOf(matchedText);
    if (source.layout) {
      storedEvidence = source.text.slice(position.start, position.end);
      const found = source.layout
        .within(position.start, position.end)
        .locate(matchedText, false);
      if (
        found === null ||
        codePointLength(found.text) > 200 ||
        codePointLength(storedEvidence) > 500
      ) {
        dropped = true;
        continue;
      }
      storedMatch = found.text;
      matchStart = position.start + found.start;
    }
    const lineStart = rfindBefore(source.text, '\n', matchStart) + 1;
    const prefix = normalizeMatchText(source.text.slice(lineStart, matchStart));
    if (isNegatedMatch(prefix, prefix.length)) {
      dropped = true;
      continue;
    }
    if (seen.has(skillId)) continue;
    seen.add(skillId);
    matches.push({
      skillId,
      matchedText: storedMatch,
      evidenceText: storedEvidence,
      confidence: 0.95,
    });
  }
  return { matches, dropped };
}

/* -------------------------------------------------------------------------- */
/* Experiences                                                                 */
/* -------------------------------------------------------------------------- */

function groundExperience(
  item: unknown,
  source: GroundingSource,
  fullApi: boolean,
): { block: Position; experience: ParsedExperience; dropped: boolean } | null {
  if (!isRecord(item)) return null;
  const block = locateQuote(
    source,
    item.evidence_text,
    item.evidence_start,
    item.evidence_end,
  );
  if (block === null) return null;
  const blockText = source.text.slice(block.start, block.end);
  const view = source.layout?.within(block.start, block.end);

  const rawRange = literal(blockText, item.raw_date_range, fullApi, view);
  if (rawRange === null || countDateRanges(blockText) !== 1) return null;
  const dateText = pyStrip(rawRange);
  const parsedRange = parseDateRange(dateText, source.referenceDate);
  if (
    parsedRange === null ||
    parsedRange.spanStart !== 0 ||
    parsedRange.spanEnd !== dateText.length
  )
    return null;
  const effectiveEnd = parsedRange.isCurrent
    ? source.referenceDate
    : parsedRange.endDate !== null
      ? parsedRange.endDate < source.referenceDate
        ? parsedRange.endDate
        : source.referenceDate
      : null;
  if (effectiveEnd === null || effectiveEnd < parsedRange.startDate)
    return null;

  let dropped = false;
  const companyName = literal(blockText, item.company_name, fullApi, view);
  const jobTitle = literal(blockText, item.job_title, fullApi, view);
  if (item.company_name && companyName === null) dropped = true;
  if (item.job_title && jobTitle === null) dropped = true;
  if (companyName === null && jobTitle === null) return null;

  let responsibilities: string[] = [];
  const rawResponsibilities = item.responsibilities;
  if (Array.isArray(rawResponsibilities)) {
    for (const value of rawResponsibilities) {
      const grounded = literal(blockText, value, fullApi, view);
      if (grounded === null) {
        if (typeof value === 'string' && pyStrip(value)) dropped = true;
      } else if (!responsibilities.includes(grounded)) {
        responsibilities.push(grounded);
      }
    }
  } else if (rawResponsibilities) {
    dropped = true;
  }
  if (!fullApi) responsibilities = responsibilities.slice(0, 50);

  let description = literal(blockText, item.description, fullApi, view);
  if (item.description && description === null) dropped = true;
  if (description === null && responsibilities.length) {
    description = responsibilities.join('\n');
    if (!fullApi) description = truncateCodePoints(description, 4000);
  }

  const offset = block.start + blockText.indexOf(rawRange);
  const experience: ParsedExperience = {
    companyName,
    jobTitle,
    startDate: parsedRange.startDate,
    endDate: parsedRange.endDate,
    isCurrent: parsedRange.isCurrent,
    description,
    responsibilities,
    rawDateRange: rawRange,
    experienceMonths: calculateExperienceMonths(
      parsedRange.startDate,
      effectiveEnd,
    ),
    ordinal: 0,
    confidence: calculateConfidence(jobTitle, companyName),
    dateSpanStart: offset,
    dateSpanEnd: offset + rawRange.length,
    evidenceStart: fullApi ? block.start : null,
    evidenceEnd: fullApi ? block.end : null,
  };
  return { block, experience, dropped };
}

export function groundExperiences(
  raw: unknown,
  source: GroundingSource,
  fullApi: boolean,
): {
  accepted: Array<{ block: Position; experience: ParsedExperience }>;
  dropped: boolean;
} {
  const accepted: Array<{ block: Position; experience: ParsedExperience }> = [];
  if (raw === undefined || raw === null) return { accepted, dropped: false };
  if (!Array.isArray(raw)) return { accepted, dropped: true };
  let dropped = !fullApi && raw.length > MAX_LLM_EXPERIENCES;
  const seenSpans = new Set<string>();
  const seenDates = new Set<number>();
  for (const item of fullApi ? raw : raw.slice(0, MAX_LLM_EXPERIENCES)) {
    const result = groundExperience(item, source, fullApi);
    if (result === null) {
      dropped = true;
      continue;
    }
    dropped = dropped || result.dropped;
    const span = `${result.block.start}:${result.block.end}`;
    const dateStart = result.experience.dateSpanStart ?? 0;
    if (seenSpans.has(span) || seenDates.has(dateStart)) continue;
    seenSpans.add(span);
    seenDates.add(dateStart);
    accepted.push({ block: result.block, experience: result.experience });
  }
  return { accepted, dropped };
}

/* -------------------------------------------------------------------------- */
/* Educations                                                                  */
/* -------------------------------------------------------------------------- */

function groundEducation(
  item: unknown,
  source: GroundingSource,
  fullApi: boolean,
): { education: ParsedEducation; dropped: boolean } | null {
  if (!isRecord(item)) return null;
  const position = locateQuote(
    source,
    item.evidence_text,
    item.evidence_start,
    item.evidence_end,
  );
  if (position === null) return null;
  const blockText = source.text.slice(position.start, position.end);
  const view = source.layout?.within(position.start, position.end);
  const parsed = parseEducationEvidenceBlock(blockText, { full: fullApi });
  if (parsed === null) return null;

  let dropped = false;
  for (const key of ['institution_name', 'degree', 'field_of_study']) {
    if (item[key] && literal(blockText, item[key], fullApi, view) === null)
      dropped = true;
  }
  const assertedStart = parseIsoDate(item.start_date);
  const assertedEnd = parseIsoDate(item.end_date);
  if (
    (assertedStart || assertedEnd) &&
    parsed.startDate === null &&
    parsed.endDate === null
  ) {
    // Asserted dates must be inside the quote; an undated quote cannot back them.
    return null;
  }
  if (
    (assertedStart && parsed.startDate === null) ||
    (assertedEnd && parsed.endDate === null)
  )
    dropped = true;
  return {
    education: {
      ...parsed,
      blockStart: position.start,
      blockEnd: position.end,
    },
    dropped,
  };
}

export function groundEducations(
  raw: unknown,
  source: GroundingSource,
  fullApi: boolean,
): { accepted: ParsedEducation[]; dropped: boolean } {
  const accepted: ParsedEducation[] = [];
  if (raw === undefined || raw === null) return { accepted, dropped: false };
  if (!Array.isArray(raw)) return { accepted, dropped: true };
  let dropped = !fullApi && raw.length > MAX_LLM_EDUCATIONS;
  const seenSpans = new Set<string>();
  for (const item of fullApi ? raw : raw.slice(0, MAX_LLM_EDUCATIONS)) {
    const result = groundEducation(item, source, fullApi);
    if (result === null) {
      dropped = true;
      continue;
    }
    dropped = dropped || result.dropped;
    const span = `${result.education.blockStart}:${result.education.blockEnd}`;
    if (seenSpans.has(span)) continue;
    seenSpans.add(span);
    accepted.push(result.education);
  }
  return { accepted, dropped };
}

/* -------------------------------------------------------------------------- */
/* Sections                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Canonical source spans only; the model may only supply a label, identified
 * either by the section's exact text (local prompt) or by the exact first line
 * it starts with (remote prompt, which never re-emits section bodies).
 */
export function mergeSections(
  canonical: readonly ResumeSection[],
  raw: unknown,
  source: GroundingSource,
): { sections: InternalSection[]; dropped: boolean } {
  let dropped = false;
  const labels = new Map<string, string>();
  const anchors: Array<{ anchor: string; code: string }> = [];
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) dropped = true;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!isRecord(item)) {
      dropped = true;
      continue;
    }
    const { code, text, starts_with: startsWith } = item;
    const quote = typeof startsWith === 'string' ? startsWith : text;
    if (
      typeof code !== 'string' ||
      !(SECTION_CODES as readonly string[]).includes(code) ||
      typeof quote !== 'string' ||
      !pyStrip(quote) ||
      !(source.layout
        ? source.layout.locate(quote, false)
        : source.text.includes(quote))
    ) {
      dropped = true;
      continue;
    }
    if (typeof startsWith === 'string') anchors.push({ anchor: quote, code });
    else if (!labels.has(quote)) labels.set(quote, code);
  }
  const startsWithAnchor = (section: ResumeSection, anchor: string): boolean =>
    source.layout
      ? collapseSpaces(pyStrip(section.text)).startsWith(
          collapseSpaces(pyStrip(anchor)),
        )
      : section.text.trimStart().startsWith(anchor.trimStart());
  // A PDF anchor only labels a section when exactly one section starts with it.
  const anchorIsUnique = (anchor: string): boolean =>
    !source.layout ||
    canonical.filter((section) => startsWithAnchor(section, anchor)).length ===
      1;
  const sections = canonical.map((section) => {
    const label =
      labels.get(section.text) ??
      anchors.find(
        ({ anchor }) =>
          startsWithAnchor(section, anchor) && anchorIsUnique(anchor),
      )?.code;
    return {
      code:
        label !== undefined && UNLABELED_SECTION_CODES.has(section.code)
          ? label
          : section.code,
      title: section.title,
      text: section.text,
      start: section.start,
      end: section.end,
    };
  });
  return { sections, dropped };
}

/* -------------------------------------------------------------------------- */
/* Response assembly                                                           */
/* -------------------------------------------------------------------------- */

function serializeSection(
  section: InternalSection,
  offsets: SourceOffsets,
): ResumeIntelligenceSection {
  return {
    code: section.code,
    title: section.title,
    text: section.text,
    evidence: section.text
      ? [
          {
            text: section.text,
            start: offsets.toCodePoint(section.start),
            end: offsets.toCodePoint(section.end),
            page: null,
          },
        ]
      : [],
  };
}

export function experienceItem(
  item: ParsedExperience,
  source: GroundingSource,
): ResumeIntelligenceExperience {
  const [startPrecision, endPrecision] = rangePrecisions(item.rawDateRange);
  return {
    companyName: item.companyName,
    jobTitle: item.jobTitle,
    startDate: item.startDate,
    endDate: item.endDate,
    isCurrent: item.isCurrent,
    description: item.description,
    responsibilities: item.responsibilities,
    rawDateRange: item.rawDateRange,
    experienceMonths: item.experienceMonths,
    ordinal: item.ordinal,
    confidence: item.confidence,
    employmentType: employmentTypeFor(
      item.jobTitle,
      entryHeadText(source.text, item.dateSpanStart, item.dateSpanEnd),
    ),
    startDatePrecision: startPrecision,
    endDatePrecision: endPrecision,
  };
}

export function educationItem(
  item: ParsedEducation,
  source: GroundingSource,
): ResumeIntelligenceEducation {
  let rawRange: string | null = null;
  let startPrecision = null;
  let endPrecision = null;
  if (item.blockStart !== null && item.blockEnd !== null) {
    [rawRange, startPrecision, endPrecision] = educationDateInfo(
      source.text.slice(item.blockStart, item.blockEnd),
    );
  }
  return {
    institutionName: item.institutionName,
    degree: item.degree,
    fieldOfStudy: item.fieldOfStudy,
    startDate: item.startDate,
    endDate: item.endDate,
    description: item.description,
    ordinal: item.ordinal,
    confidence: item.confidence,
    degreeLevel: degreeLevelFor(item.degree),
    rawDateRange: rawRange,
    startDatePrecision: startPrecision,
    endDatePrecision: endPrecision,
  };
}

function toSkill(item: SkillDictionaryMatch): ResumeIntelligenceSkill {
  return {
    skillId: item.skillId,
    matchedText: item.matchedText,
    evidenceText: item.evidenceText,
    confidence: item.confidence,
  };
}

function internalSections(
  sections: readonly ResumeSection[],
): InternalSection[] {
  return sections.map((section) => ({ ...section }));
}

export function buildResponseFromRuleBased(
  result: ResumeIntelligenceResult,
  warnings: string[],
  source: GroundingSource,
): IntelligenceBuild {
  const sections = internalSections(result.sections);
  return {
    response: {
      version: '2',
      detectedLanguage: result.detectedLanguage,
      sections: sections.map((section) =>
        serializeSection(section, source.offsets),
      ),
      skills: result.skills.map(toSkill),
      experiences: result.experiences.map((item) =>
        experienceItem(item, source),
      ),
      educations: result.educations.map((item) => educationItem(item, source)),
      experienceSummary: {
        summedMonths: result.summedExperienceMonths,
        uniqueMonths: result.uniqueExperienceMonths,
      },
      warnings,
    },
    sections,
    experiences: [...result.experiences],
    educations: [...result.educations],
    llmUsed: false,
    apiDocument: null,
  };
}

export function buildResponseFromLlm(
  data: Json,
  source: GroundingSource,
  rule: ResumeIntelligenceResult,
  fullApi: boolean,
): IntelligenceBuild {
  const { referenceDate } = source;

  // The rule detector is authoritative; the model answer is only a fallback
  // when the rules cannot decide, since it is unverifiable and often wrong for
  // proper names or mixed-language headings.
  let detectedLanguage = rule.detectedLanguage;
  if (detectedLanguage === null) {
    const llmLanguage = data.detected_language;
    if (llmLanguage === 'vi' || llmLanguage === 'en' || llmLanguage === 'mixed')
      detectedLanguage = llmLanguage;
  }

  const { sections, dropped: sectionsDropped } = mergeSections(
    rule.sections,
    data.sections,
    source,
  );

  const { accepted: llmExperiences, dropped: experiencesDropped } =
    groundExperiences(data.experiences, source, fullApi);
  const covered = llmExperiences.map(({ block }) => block);
  const mergedExperiences: ParsedExperience[] = llmExperiences.map(
    ({ experience }) => experience,
  );
  for (const ruleExperience of fullApi ? [] : rule.experiences) {
    const start = ruleExperience.dateSpanStart;
    const end = ruleExperience.dateSpanEnd;
    if (
      start !== null &&
      end !== null &&
      covered.some((block) => block.start <= start && end <= block.end)
    )
      continue;
    mergedExperiences.push(ruleExperience);
  }
  mergedExperiences.sort(
    (a, b) => (a.dateSpanStart ?? 0) - (b.dateSpanStart ?? 0),
  );
  const experiences = mergedExperiences.map((item, ordinal) => ({
    ...item,
    ordinal,
  }));

  const { accepted: llmEducations, dropped: educationsDropped } =
    groundEducations(data.educations, source, fullApi);
  const mergedEducations: ParsedEducation[] = [...llmEducations];
  for (const ruleEducation of fullApi ? [] : rule.educations) {
    const start = ruleEducation.blockStart;
    const end = ruleEducation.blockEnd;
    if (
      start !== null &&
      end !== null &&
      llmEducations.some(
        (accepted) =>
          start < (accepted.blockEnd ?? 0) && (accepted.blockStart ?? 0) < end,
      )
    )
      continue;
    mergedEducations.push(ruleEducation);
  }
  mergedEducations.sort((a, b) => (a.blockStart ?? 0) - (b.blockStart ?? 0));
  const educations = mergedEducations.map((item, ordinal) => ({
    ...item,
    ordinal,
  }));

  const summedMonths = experiences.reduce(
    (sum, item) => sum + item.experienceMonths,
    0,
  );
  const uniqueMonths = calculateUniqueExperienceMonths(
    experiences,
    referenceDate,
  );

  const warnings = rule.warnings.filter(
    (warning) =>
      !warning.startsWith('EXPERIENCE_') &&
      !warning.startsWith('EDUCATION_') &&
      warning !== 'LANGUAGE_UNDETERMINED',
  );
  if (detectedLanguage === null) warnings.push('LANGUAGE_UNDETERMINED');
  if (!experiences.length) {
    const own = rule.warnings.filter((warning) =>
      warning.startsWith('EXPERIENCE_'),
    );
    warnings.push(...(own.length ? own : ['EXPERIENCE_SECTION_NOT_FOUND']));
  }
  if (!educations.length) {
    const own = rule.warnings.filter((warning) =>
      warning.startsWith('EDUCATION_'),
    );
    warnings.push(...(own.length ? own : ['EDUCATION_SECTION_NOT_FOUND']));
  }
  if (sectionsDropped || experiencesDropped || educationsDropped)
    warnings.push(WARNING_UNGROUNDED);

  let skills = fullApi ? [] : rule.skills;
  const response: ResumeIntelligenceV2Response = {
    version: '2',
    detectedLanguage,
    sections: sections.map((section) =>
      serializeSection(section, source.offsets),
    ),
    skills: [],
    experiences: experiences.map((item) => experienceItem(item, source)),
    educations: educations.map((item) => educationItem(item, source)),
    experienceSummary: { summedMonths, uniqueMonths },
    warnings: [...new Set(warnings)],
  };
  if (fullApi) {
    const grounded = groundSkillMatches(data.skills, source, skills);
    skills = grounded.matches;
    if (grounded.dropped && !response.warnings.includes(WARNING_UNGROUNDED))
      response.warnings.push(WARNING_UNGROUNDED);
  }
  response.skills = skills.map(toSkill);
  return {
    response,
    sections,
    experiences,
    educations,
    llmUsed: true,
    apiDocument: fullApi ? data : null,
  };
}
