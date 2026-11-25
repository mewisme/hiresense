/**
 * `profile-1` construction (port of apps/ai `api/resume_profile.py`).
 *
 * Two paths share one builder:
 *  - rule/local path: rules produce everything; optional per-section model
 *    passes (header, projects, certifications) are grounded or dropped, and
 *    fall back to rules per section;
 *  - full-document remote path: the validated remote document is grounded
 *    against the complete, unmodified source and nothing is clipped.
 *
 * Offsets are UTF-16 internally and Unicode code points once serialized.
 */
import type {
  ResumeIntelligenceV2Response,
  ResumeProfile,
  ResumeProfileAdditional,
  ResumeProfileCertification,
  ResumeProfileEducation,
  ResumeProfileExperience,
  ResumeProfileLanguage,
  ResumeProfileProject,
  ResumeProfileSection,
  ResumeProfileSummary,
  ResumeProfileV2Request,
  ProfileField,
  ProfileSpan,
  ResumeProfileLink,
  ResumeProfilePhone,
  LinkKind,
  CefrLevel,
  AdditionalCode,
} from '@hiresense/types';
import {
  extractSkillDictionaryMatches,
  type SkillAliasEntry,
  type SkillDictionaryEntry,
} from '../../skills/skill-dictionary-matcher';
import {
  extractEmails,
  extractLinks,
  extractPhones,
  pageForOffset,
  type LinkMatch,
  type PageSpanLike,
} from './resume-contacts';
import {
  certificationExtras,
  derive,
  extractSensitive,
  gpaFor,
  guessFullName,
  iterContentLines,
  parseAdditional,
  parseLanguages,
  parseSkillList,
  splitBlocks,
  splitTrailingDate,
  type BlockData,
} from './resume-profile-rules';
import { calculateUniqueExperienceMonths } from './resume-rule-intelligence';
import {
  isRecord,
  literal,
  locateQuote,
  WARNING_UNGROUNDED,
  rfindBefore,
  type IntelligenceBuild,
  type InternalSection,
  type QuoteSource,
} from './resume-grounding';
import {
  ADDITIONAL_CODES,
  type ProfileSectionCode,
} from './resume-document.schema';
import {
  codePointLength,
  type LayoutQuoteIndex,
  pyCasefold,
  pyRegExp,
  pyRstrip,
  pyStrip,
  SourceOffsets,
  splitLines,
  truncateCodePoints,
} from './source-text.util';

export const MAX_WINDOW_CHARS = 6000;
export const MAX_WINDOWS_PER_SECTION = 4;
export const MAX_ENTRIES = 30;
export const MAX_EVIDENCE_CHARS = 2000;
export const MAX_FIELD_CHARS = 2000;
export const MAX_SUMMARY_CHARS = 5000;
export const MAX_EMAILS = 5;
export const MAX_PHONES = 5;
export const MAX_LINKS = 20;
export const FALLBACK_HEADER_CHARS = 800;

const BULLET_PREFIX = pyRegExp('^[\\s•●▪◦‣·\\-–—*]+');
const BLANK_LINE = /\n[ \t]*\n/g;

type Json = Record<string, unknown>;

/** Runs one profile-section model pass; absent when no model may be used. */
export type ProfileSectionExtractor = (
  code: ProfileSectionCode,
  windowText: string,
) => Promise<unknown>;

export interface BuildProfileInput {
  request: ResumeProfileV2Request;
  text: string;
  offsets: SourceOffsets;
  build: IntelligenceBuild;
  /** Null when no model may run for sections (rules only). */
  extractSection: ProfileSectionExtractor | null;
  /** The model is enabled but not ready: report the rule fallback. */
  warnNotReady: boolean;
  /** Called with every section payload that contributed to the profile. */
  onContribution?: (data: Json) => void;
  /** Whitespace-tolerant source index; set only after a remote PDF extraction. */
  layout?: LayoutQuoteIndex;
}

interface Span16 {
  text: string;
  start: number;
  end: number;
}

interface SectionOutcome {
  results: Json[];
  /** Windows beyond the model budget; covered by the rules. */
  ruleWindows: Array<[number, number]>;
}

/** UTF-16 windows of at most MAX_WINDOW_CHARS cut at blank-line boundaries. */
export function splitWindows(text: string): Array<[number, number]> {
  if (text.length <= MAX_WINDOW_CHARS) return [[0, text.length]];
  const units: Array<[number, number]> = [];
  let cursor = 0;
  for (const match of text.matchAll(BLANK_LINE)) {
    const end = match.index + match[0].length;
    units.push([cursor, end]);
    cursor = end;
  }
  if (cursor < text.length) units.push([cursor, text.length]);

  const windows: Array<[number, number]> = [];
  let currentStart: number | null = null;
  let currentEnd = 0;
  for (const [rawStart, unitEnd] of units) {
    let unitStart = rawStart;
    // One block longer than a window is hard-split, preferring line breaks.
    while (unitEnd - unitStart > MAX_WINDOW_CHARS) {
      const found = text.lastIndexOf('\n', unitStart + MAX_WINDOW_CHARS - 1);
      const cut = found <= unitStart ? unitStart + MAX_WINDOW_CHARS : found + 1;
      if (currentStart !== null) {
        windows.push([currentStart, currentEnd]);
        currentStart = null;
      }
      windows.push([unitStart, cut]);
      unitStart = cut;
    }
    if (unitEnd <= unitStart) continue;
    if (currentStart === null) {
      currentStart = unitStart;
      currentEnd = unitEnd;
    } else if (unitEnd - currentStart <= MAX_WINDOW_CHARS) {
      currentEnd = unitEnd;
    } else {
      windows.push([currentStart, currentEnd]);
      currentStart = unitStart;
      currentEnd = unitEnd;
    }
  }
  if (currentStart !== null) windows.push([currentStart, currentEnd]);
  return windows;
}

/** Spans over one source, serialized in code points with page numbers. */
class SpanFactory {
  readonly pagesUtf16: PageSpanLike[];

  constructor(
    readonly text: string,
    readonly offsets: SourceOffsets,
    readonly pages: ResumeProfileV2Request['pages'],
    readonly full: boolean,
  ) {
    this.pagesUtf16 = (pages ?? []).map((item) => ({
      page: item.page,
      start: offsets.toUtf16(Math.min(item.start, offsets.length)),
      end: offsets.toUtf16(Math.min(item.end, offsets.length)),
    }));
  }

  span16(start: number, end: number, cap = MAX_EVIDENCE_CHARS): Span16 {
    let limit = Math.min(end, this.text.length);
    if (!this.full) {
      const capped = this.offsets.toUtf16(
        Math.min(this.offsets.toCodePoint(start) + cap, this.offsets.length),
      );
      limit = Math.min(limit, capped);
    }
    return { text: this.text.slice(start, limit), start, end: limit };
  }

  serialize(span: Span16): ProfileSpan {
    return {
      text: span.text,
      start: this.offsets.toCodePoint(span.start),
      end: this.offsets.toCodePoint(span.end),
      page: pageForOffset(this.pagesUtf16, span.start),
    };
  }

  span(start: number, end: number, cap = MAX_EVIDENCE_CHARS): ProfileSpan {
    return this.serialize(this.span16(start, end, cap));
  }

  /** The UTF-16 range of a serialized span that points into this source. */
  range16(span: ProfileSpan): [number, number] | null {
    if (span.start === null || span.end === null) return null;
    return [this.offsets.toUtf16(span.start), this.offsets.toUtf16(span.end)];
  }
}

function field(value: string, evidence: ProfileSpan): ProfileField<string> {
  return { value, evidence };
}

function urlsInside(links: readonly LinkMatch[], start: number, end: number) {
  const urls: string[] = [];
  for (const link of links) {
    if (
      link.start !== null &&
      link.end !== null &&
      start <= link.start &&
      link.end <= end &&
      !urls.includes(link.url)
    )
      urls.push(link.url);
  }
  return urls.slice(0, MAX_ENTRIES);
}

function uniqueBySpan<T extends { evidence: ProfileSpan }>(items: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const key = `${item.evidence.start}:${item.evidence.end}`;
    if (item.evidence.start !== null && seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

/** Start of the entry: its date line plus up to two identity lines above. */
function headStart(text: string, dateSpanStart: number, lowerBound: number) {
  const lineStart = rfindBefore(text, '\n', dateSpanStart) + 1;
  let start = lineStart;
  for (let step = 0; step < 2; step += 1) {
    if (start <= lowerBound) break;
    const previousStart = rfindBefore(text, '\n', start - 1) + 1;
    if (previousStart < lowerBound) break;
    const previous = pyStrip(text.slice(previousStart, start - 1));
    if (
      !previous ||
      codePointLength(previous) > 120 ||
      BULLET_PREFIX.test(previous.slice(0, 1))
    )
      break;
    start = previousStart;
  }
  return start;
}

function textOrNull(value: string): string | null {
  return value ? value : null;
}

export async function buildProfile(
  input: BuildProfileInput,
): Promise<ResumeProfile> {
  const { request, text, offsets, build } = input;
  const apiDocument = build.apiDocument;
  const spans = new SpanFactory(
    text,
    offsets,
    request.pages,
    apiDocument !== null,
  );
  const intelligence = build.response;
  const sections = build.sections.filter((section) => section.text);
  const skillsById = new Map(request.skills.map((item) => [item.id, item]));
  const dictSkills: SkillDictionaryEntry[] = request.skills.map((item) => ({
    id: item.id,
    name: item.name,
    normalizedName: item.normalizedName,
  }));
  const dictAliases: SkillAliasEntry[] = request.aliases.map((item) => ({
    skillId: item.skillId,
    alias: item.alias,
  }));
  const warnings: string[] = [...intelligence.warnings];
  const dropped = { projects: 0, certifications: 0 };
  let llmSectionsUsed = false;

  const technologies = (blockText: string): string[] => {
    const names: string[] = [];
    for (const match of extractSkillDictionaryMatches(
      blockText,
      dictSkills,
      dictAliases,
    )) {
      const entry = skillsById.get(match.skillId);
      if (entry && !names.includes(entry.name)) names.push(entry.name);
    }
    return names;
  };

  // Contacts and links come from the full text.
  const linkMatches = extractLinks(text, request.links ?? [], spans.pagesUtf16);
  let emails = extractEmails(text, spans.pagesUtf16);
  let phones = extractPhones(text, spans.pagesUtf16);
  if (apiDocument === null) {
    emails = emails.slice(0, MAX_EMAILS);
    phones = phones.slice(0, MAX_PHONES);
  }

  // Header region: the header section, or the start of a heading-less resume.
  let header: InternalSection | undefined = sections.find(
    (item) => item.code === 'header',
  );
  if (header === undefined && sections.length && sections[0].code === 'other') {
    const first = sections[0];
    const cut = truncateCodePoints(first.text, FALLBACK_HEADER_CHARS);
    header = {
      code: 'header',
      title: null,
      text: cut,
      start: first.start,
      end: first.start + cut.length,
    };
  }

  const extractSection = apiDocument === null ? input.extractSection : null;
  if (apiDocument === null && extractSection === null && input.warnNotReady)
    warnings.push('LLM_PROFILE_NOT_READY_FALLBACK_RULE_BASED');

  /** Model payloads for every window, or null when the rules must run. */
  const runLlmSection = async (
    section: InternalSection,
  ): Promise<SectionOutcome | null> => {
    if (apiDocument !== null) return { results: [], ruleWindows: [] };
    if (extractSection === null) return null;
    const code = section.code as ProfileSectionCode;
    const windows = splitWindows(section.text);
    const results: Json[] = [];
    try {
      for (const [start, end] of windows.slice(0, MAX_WINDOWS_PER_SECTION)) {
        const data = await extractSection(code, section.text.slice(start, end));
        if (!isRecord(data)) throw new Error('Object expected');
        results.push(data);
      }
    } catch {
      // Never interpolate the message: it can echo private resume text.
      warnings.push(`LLM_PROFILE_SECTION_FAILED:${section.code}`);
      return null;
    }
    llmSectionsUsed = true;
    for (const data of results) input.onContribution?.(data);
    const ruleWindows = windows.slice(MAX_WINDOWS_PER_SECTION);
    if (windows.length > MAX_WINDOWS_PER_SECTION)
      warnings.push(`PROFILE_SECTION_TRUNCATED:${section.code}`);
    return { results, ruleWindows };
  };

  const sectionSource = (section: InternalSection): QuoteSource => ({
    text: section.text,
    offsets: new SourceOffsets(section.text),
  });

  // Header ------------------------------------------------------------------
  let fullName: ProfileField<string> | null = null;
  let headline: ProfileField<string> | null = null;
  let address: ProfileField<string> | null = null;
  let headerUngrounded = false;
  if (header !== undefined) {
    const outcome = await runLlmSection(header);
    const headerSource = sectionSource(header);
    for (const data of outcome?.results ?? []) {
      for (const key of ['fullName', 'headline', 'addressLine'] as const) {
        const value = data[key];
        if (value === null || value === undefined) continue;
        const position = locateQuote(headerSource, value);
        if (
          position === null ||
          typeof value !== 'string' ||
          codePointLength(value) > MAX_FIELD_CHARS
        ) {
          headerUngrounded = true;
          continue;
        }
        const value16 = field(
          value,
          spans.span(
            header.start + position.start,
            header.start + position.end,
          ),
        );
        if (key === 'fullName' && fullName === null) fullName = value16;
        else if (key === 'headline' && headline === null) headline = value16;
        else if (key === 'addressLine' && address === null) address = value16;
      }
    }
    if (fullName === null) {
      const guess = guessFullName(header.text, header.start);
      if (guess !== null)
        fullName = field(guess.fullName, spans.span(guess.start, guess.end));
    }
  }
  if (headerUngrounded) warnings.push(WARNING_UNGROUNDED);

  // Projects and certifications -----------------------------------------------
  const projectFromBlock = (block: BlockData): ResumeProfileProject => {
    const lines = splitLines(block.text);
    const rest = lines
      .slice(1)
      .map((line) => pyStrip(line.replace(BULLET_PREFIX, '')));
    const highlights = lines
      .slice(1)
      .filter(
        (line) =>
          pyStrip(line) && BULLET_PREFIX.test(pyStrip(line).slice(0, 1) || ' '),
      )
      .map((line) => pyStrip(line.replace(BULLET_PREFIX, '')))
      .slice(0, MAX_ENTRIES);
    const description = textOrNull(
      truncateCodePoints(
        rest.filter((item) => item).join('\n'),
        MAX_FIELD_CHARS,
      ),
    );
    return {
      ordinal: 0,
      evidence: spans.span(block.start, block.end),
      name: textOrNull(truncateCodePoints(block.firstLine, MAX_FIELD_CHARS)),
      role: null,
      description: highlights.length ? null : description,
      highlights,
      technologies: technologies(block.text),
      urls: urlsInside(linkMatches, block.start, block.end),
    };
  };

  const certificationFromLine = (
    lineText: string,
    start: number,
    end: number,
  ): ResumeProfileCertification | null => {
    const parsed = splitTrailingDate(lineText);
    if (!parsed.name) return null;
    const [raw, iso, precision, score] = certificationExtras(lineText);
    return {
      ordinal: 0,
      evidence: spans.span(start, end),
      name: truncateCodePoints(parsed.name, MAX_FIELD_CHARS),
      issuer: null,
      issueDateRaw: raw,
      issueDate: iso,
      issueDatePrecision: precision,
      score,
    };
  };

  /** The entry's evidence quote located in the section. */
  const groundEvidence = (
    entry: unknown,
    section: InternalSection,
    sectionQuote: QuoteSource,
  ) => {
    if (!isRecord(entry)) return null;
    const position = locateQuote(sectionQuote, entry.evidenceText);
    if (position === null) return null;
    const start = section.start + position.start;
    const span = spans.span16(start, section.start + position.end);
    return {
      block: section.text.slice(
        position.start,
        position.start + span.text.length,
      ),
      start,
      end: start + span.text.length,
      entry,
    };
  };

  const groundProject = (
    entry: unknown,
    section: InternalSection,
    sectionQuote: QuoteSource,
  ): ResumeProfileProject | null => {
    const grounded = groundEvidence(entry, section, sectionQuote);
    if (grounded === null) return null;
    const { block, start, end, entry: item } = grounded;
    const name = literal(block, item.name);
    const role = literal(block, item.role);
    const description = literal(block, item.description);
    const highlights: string[] = [];
    for (const value of Array.isArray(item.highlights) ? item.highlights : []) {
      const grounded16 = literal(block, value);
      if (grounded16 !== null && !highlights.includes(grounded16))
        highlights.push(truncateCodePoints(grounded16, MAX_FIELD_CHARS));
    }
    return {
      ordinal: 0,
      evidence: spans.span(start, end),
      name: name ? truncateCodePoints(name, MAX_FIELD_CHARS) : null,
      role: role ? truncateCodePoints(role, MAX_FIELD_CHARS) : null,
      description: description
        ? truncateCodePoints(description, MAX_FIELD_CHARS)
        : null,
      highlights: highlights.slice(0, MAX_ENTRIES),
      technologies: technologies(block),
      urls: urlsInside(linkMatches, start, end),
    };
  };

  const groundCertification = (
    entry: unknown,
    section: InternalSection,
    sectionQuote: QuoteSource,
  ): ResumeProfileCertification | null => {
    const grounded = groundEvidence(entry, section, sectionQuote);
    if (grounded === null) return null;
    const { block, start, end, entry: item } = grounded;
    const name = literal(block, item.name);
    if (name === null) return null;
    const issuer = literal(block, item.issuer);
    const [raw, iso, precision, score] = certificationExtras(block);
    return {
      ordinal: 0,
      evidence: spans.span(start, end),
      name: truncateCodePoints(name, MAX_FIELD_CHARS),
      issuer: issuer ? truncateCodePoints(issuer, MAX_FIELD_CHARS) : null,
      issueDateRaw: raw,
      issueDate: iso,
      issueDatePrecision: precision,
      score,
    };
  };

  let projects: ResumeProfileProject[] = [];
  let certifications: ResumeProfileCertification[] = [];

  for (const section of sections.filter((item) => item.code === 'projects')) {
    const outcome = await runLlmSection(section);
    const ruleRegions: Array<[number, number]> =
      outcome === null ? [[0, section.text.length]] : outcome.ruleWindows;
    const sectionQuote = sectionSource(section);
    for (const data of outcome?.results ?? []) {
      const entries = data.entries;
      for (const entry of Array.isArray(entries)
        ? entries.slice(0, MAX_ENTRIES)
        : []) {
        const project = groundProject(entry, section, sectionQuote);
        if (project === null) dropped.projects += 1;
        else projects.push(project);
      }
    }
    for (const [start, end] of ruleRegions)
      for (const block of splitBlocks(
        section.text.slice(start, end),
        section.start + start,
      ))
        projects.push(projectFromBlock(block));
  }

  for (const section of sections.filter(
    (item) => item.code === 'certifications',
  )) {
    const outcome = await runLlmSection(section);
    const ruleRegions: Array<[number, number]> =
      outcome === null ? [[0, section.text.length]] : outcome.ruleWindows;
    const sectionQuote = sectionSource(section);
    for (const data of outcome?.results ?? []) {
      const entries = data.entries;
      for (const entry of Array.isArray(entries)
        ? entries.slice(0, MAX_ENTRIES)
        : []) {
        const certification = groundCertification(entry, section, sectionQuote);
        if (certification === null) dropped.certifications += 1;
        else certifications.push(certification);
      }
    }
    for (const [start, end] of ruleRegions)
      for (const line of iterContentLines(
        section.text.slice(start, end),
        section.start + start,
      )) {
        const certification = certificationFromLine(
          line.text,
          line.start,
          line.end,
        );
        if (certification !== null) certifications.push(certification);
      }
  }

  projects = uniqueBySpan(projects)
    .slice(0, MAX_ENTRIES)
    .map((item, ordinal) => ({ ...item, ordinal }));
  certifications = uniqueBySpan(certifications)
    .slice(0, MAX_ENTRIES)
    .map((item, ordinal) => ({ ...item, ordinal }));

  // Experiences / educations from the intelligence records ----------------------
  const experiences = buildExperiences(
    text,
    spans,
    sections,
    build,
    intelligence,
    technologies,
  );
  const educations: ResumeProfileEducation[] = build.educations.map(
    (parsed, index) => {
      const item = intelligence.educations[index];
      let blockText = '';
      let evidence: ProfileSpan;
      if (parsed.blockStart !== null && parsed.blockEnd !== null) {
        blockText = text.slice(parsed.blockStart, parsed.blockEnd);
        evidence = spans.span(parsed.blockStart, parsed.blockEnd);
      } else {
        evidence = {
          text: item.degree || item.institutionName || '',
          start: null,
          end: null,
          page: null,
        };
      }
      const gpa = gpaFor(blockText);
      return {
        ordinal: index,
        evidence,
        institutionName: item.institutionName,
        degree: item.degree,
        degreeLevel: item.degreeLevel ?? null,
        fieldOfStudy: item.fieldOfStudy,
        rawDateRange: item.rawDateRange ?? null,
        startDate: item.startDate,
        startDatePrecision: item.startDatePrecision ?? null,
        endDate: item.endDate,
        endDatePrecision: item.endDatePrecision ?? null,
        gpa: gpa ? { raw: gpa.raw, value: gpa.value, scale: gpa.scale } : null,
      };
    },
  );

  // Remaining rule-derived parts ------------------------------------------------
  const summarySection = sections.find((item) => item.code === 'summary');
  let summary: ResumeProfileSummary | null = null;
  if (summarySection !== undefined) {
    const cut = truncateCodePoints(summarySection.text, MAX_SUMMARY_CHARS);
    summary = {
      title: summarySection.title,
      text: cut,
      evidence: spans.span(
        summarySection.start,
        summarySection.start + cut.length,
        MAX_SUMMARY_CHARS,
      ),
    };
  }

  const languages: ResumeProfileLanguage[] = [];
  for (const section of sections.filter((item) => item.code === 'languages')) {
    for (const entry of parseLanguages(section.text, section.start)) {
      languages.push({
        ordinal: languages.length,
        evidence: spans.span(entry.start, entry.end),
        name: entry.name,
        proficiencyRaw: entry.proficiencyRaw,
        cefr: entry.cefr as CefrLevel | null,
        testName: entry.testName,
        testScore: entry.testScore,
      });
    }
  }

  const listed: ResumeProfile['skills']['listed'] = [];
  const seenSkills = new Set<string>();
  for (const section of sections.filter((item) => item.code === 'skills')) {
    for (const entry of parseSkillList(section.text, section.start)) {
      const key = pyCasefold(entry.name);
      if (seenSkills.has(key)) continue;
      seenSkills.add(key);
      listed.push({
        name: entry.name,
        evidence: spans.span(entry.start, entry.end),
      });
    }
  }
  const recognized: string[] = [];
  for (const match of intelligence.skills) {
    const entry = skillsById.get(match.skillId);
    if (entry && !recognized.includes(entry.name)) recognized.push(entry.name);
  }

  const additional: ResumeProfileAdditional[] = parseAdditional(sections).map(
    (item) => ({
      code: item.code as AdditionalCode,
      heading: item.heading,
      items: item.items.map((line) => ({
        text: line.text,
        rawDateRange: line.rawDateRange,
        evidence: spans.span(line.start, line.end),
      })),
    }),
  );

  const sensitiveValues =
    header !== undefined ? extractSensitive(header.text, header.start) : {};
  const sensitive = (
    key: keyof typeof sensitiveValues,
  ): ProfileField<string> | null => {
    const found = sensitiveValues[key];
    return found
      ? field(found.value, spans.span(found.start, found.end))
      : null;
  };

  const personal: ResumeProfile['personal'] = {
    fullName,
    headline,
    emails: emails.map((item) =>
      field(item.value, spans.span(item.start, item.end)),
    ),
    phones: phones.map((item): ResumeProfilePhone => ({
      value: text.slice(item.start, item.end),
      e164: item.e164,
      evidence: spans.span(item.start, item.end),
    })),
    address,
    links: (apiDocument === null
      ? linkMatches.slice(0, MAX_LINKS)
      : linkMatches
    ).map((item): ResumeProfileLink => ({
      kind: item.kind as LinkKind,
      url: item.url,
      source: item.source,
      evidence:
        item.start !== null && item.end !== null
          ? spans.span(item.start, item.end)
          : null,
    })),
  };

  const derived = derive(
    build.experiences,
    educations,
    request.referenceDate,
    calculateUniqueExperienceMonths(build.experiences, request.referenceDate),
  );

  const language = intelligence.detectedLanguage;
  const profile: ResumeProfile = {
    schemaVersion: 'profile-1',
    detectedLanguage:
      language === 'vi' || language === 'en' || language === 'mixed'
        ? language
        : null,
    personal,
    sensitive: {
      dateOfBirth: sensitive('dateOfBirth'),
      gender: sensitive('gender'),
      maritalStatus: sensitive('maritalStatus'),
      nationality: sensitive('nationality'),
    },
    summary,
    experiences,
    educations,
    projects,
    certifications,
    languages,
    skills: { listed, recognized },
    additional,
    sections: sections.map((item): ResumeProfileSection => ({
      code: item.code,
      title: item.title,
      start: offsets.toCodePoint(item.start),
      end: offsets.toCodePoint(item.end),
      page: pageForOffset(spans.pagesUtf16, item.start),
    })),
    derived,
    quality: {
      extractionPath: build.llmUsed || llmSectionsUsed ? 'llm' : 'rule',
      warnings: [...new Set(warnings)],
      dropped: {
        experiences: 0,
        educations: 0,
        projects: dropped.projects,
        certifications: dropped.certifications,
      },
    },
    source: null,
  };
  if (apiDocument !== null)
    applyApiProfile(
      profile,
      apiDocument,
      spans,
      technologies,
      linkMatches,
      input.layout,
    );
  return profile;
}

/* -------------------------------------------------------------------------- */
/* Experiences                                                                 */
/* -------------------------------------------------------------------------- */

function buildExperiences(
  text: string,
  spans: SpanFactory,
  sections: readonly InternalSection[],
  build: IntelligenceBuild,
  intelligence: ResumeIntelligenceV2Response,
  technologies: (blockText: string) => string[],
): ResumeProfileExperience[] {
  const parsedItems = build.experiences;
  const heads: Array<number | null> = [];
  let previousDateEnd = 0;
  for (const parsed of parsedItems) {
    if (parsed.dateSpanStart === null || parsed.dateSpanEnd === null) {
      heads.push(null);
      continue;
    }
    heads.push(headStart(text, parsed.dateSpanStart, previousDateEnd));
    previousDateEnd = parsed.dateSpanEnd;
  }

  return parsedItems.map((parsed, index) => {
    const item = intelligence.experiences[index];
    const head = heads[index];
    let evidence: ProfileSpan;
    let blockText = '';
    if (
      spans.full &&
      parsed.evidenceStart !== null &&
      parsed.evidenceEnd !== null
    ) {
      const span = spans.span16(parsed.evidenceStart, parsed.evidenceEnd);
      evidence = spans.serialize(span);
      blockText = span.text;
    } else if (head === null || parsed.dateSpanEnd === null) {
      evidence = {
        text: item.rawDateRange,
        start: null,
        end: null,
        page: null,
      };
    } else {
      const container = sections.find(
        (section) => section.start <= head && head < section.end,
      );
      const containerEnd = container ? container.end : text.length;
      let nextHead: number | null = null;
      for (let later = index + 1; later < heads.length; later += 1) {
        if (heads[later] !== null) {
          nextHead = heads[later];
          break;
        }
      }
      const end = Math.min(
        containerEnd,
        nextHead !== null && nextHead > head ? nextHead : containerEnd,
      );
      const trimmedEnd = head + pyRstrip(text.slice(head, end)).length;
      const span = spans.span16(head, trimmedEnd);
      evidence = spans.serialize(span);
      blockText = text.slice(head, span.end);
    }
    return {
      ordinal: index,
      evidence,
      companyName: item.companyName,
      jobTitle: item.jobTitle,
      employmentType: item.employmentType ?? null,
      rawDateRange: item.rawDateRange,
      startDate: item.startDate,
      startDatePrecision: item.startDatePrecision ?? null,
      endDate: item.endDate,
      endDatePrecision: item.endDatePrecision ?? null,
      isCurrent: item.isCurrent,
      experienceMonths: item.experienceMonths,
      description: item.description,
      responsibilities: [...item.responsibilities],
      technologies: blockText ? technologies(blockText) : [],
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Full-document remote profile                                                */
/* -------------------------------------------------------------------------- */

const ALLOWED_ADDITIONAL = new Set<string>(ADDITIONAL_CODES);

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Ground the single remote document against the complete, unmodified source. */
function applyApiProfile(
  profile: ResumeProfile,
  document: Json,
  spans: SpanFactory,
  technologies: (blockText: string) => string[],
  links: readonly LinkMatch[],
  layout?: LayoutQuoteIndex,
): void {
  const { text, offsets } = spans;
  const quoteSource: QuoteSource = { text, offsets, layout };
  const raw = isRecord(document.profile) ? document.profile : {};
  const covered: Array<[number, number]> = [];
  let rejected = false;

  const evidence = (entry: unknown): Span16 | null => {
    if (!isRecord(entry)) {
      rejected = true;
      return null;
    }
    const position = locateQuote(
      quoteSource,
      entry.evidenceText,
      entry.evidenceStart,
      entry.evidenceEnd,
    );
    if (position === null) {
      rejected = true;
      return null;
    }
    return spans.span16(position.start, position.end);
  };

  const ground = (span: Span16, value: unknown): string | null => {
    const result = literal(
      span.text,
      value,
      true,
      layout?.within(span.start, span.end),
    );
    if (result === null && value !== null && value !== undefined)
      rejected = true;
    if (result !== null) {
      const start = span.start + span.text.indexOf(result);
      covered.push([start, start + result.length]);
    }
    return result;
  };

  const fieldOf = (
    span: Span16,
    value: unknown,
  ): ProfileField<string> | null => {
    const result = ground(span, value);
    if (result === null) return null;
    const start = span.start + span.text.indexOf(result);
    return field(result, spans.span(start, start + result.length));
  };

  const header = isRecord(raw.header) ? raw.header : {};
  const sensitive = isRecord(header.sensitive) ? header.sensitive : {};
  const hasHeaderFacts =
    ['fullName', 'headline', 'addressLine'].some(
      (key) => header[key] != null,
    ) || Object.values(sensitive).some((value) => value != null);
  const headerSpan =
    hasHeaderFacts ||
    (header.evidenceText !== undefined && header.evidenceText !== null)
      ? evidence(header)
      : null;
  profile.personal.fullName = headerSpan
    ? fieldOf(headerSpan, header.fullName)
    : null;
  profile.personal.headline = headerSpan
    ? fieldOf(headerSpan, header.headline)
    : null;
  profile.personal.address = headerSpan
    ? fieldOf(headerSpan, header.addressLine)
    : null;
  profile.sensitive = {
    dateOfBirth: headerSpan ? fieldOf(headerSpan, sensitive.dateOfBirth) : null,
    gender: headerSpan ? fieldOf(headerSpan, sensitive.gender) : null,
    maritalStatus: headerSpan
      ? fieldOf(headerSpan, sensitive.maritalStatus)
      : null,
    nationality: headerSpan ? fieldOf(headerSpan, sensitive.nationality) : null,
  };

  const summary = raw.summary;
  const summarySpan = isRecord(summary) ? evidence(summary) : null;
  profile.summary = null;
  if (summarySpan && isRecord(summary)) {
    const summaryText = ground(summarySpan, summary.text);
    const title = ground(summarySpan, summary.title);
    if (summaryText)
      profile.summary = {
        title,
        text: summaryText,
        evidence: spans.serialize(summarySpan),
      };
  }

  profile.projects = [];
  for (const entry of asList(raw.projects)) {
    const span = evidence(entry);
    if (span === null || !isRecord(entry)) continue;
    profile.projects.push({
      ordinal: profile.projects.length,
      evidence: spans.serialize(span),
      name: ground(span, entry.name),
      role: ground(span, entry.role),
      description: ground(span, entry.description),
      highlights: asList(entry.highlights)
        .map((item) => ground(span, item))
        .filter((value): value is string => value !== null),
      technologies: technologies(span.text),
      urls: links
        .filter(
          (link) =>
            link.start !== null &&
            link.end !== null &&
            span.start <= link.start &&
            link.end <= span.end,
        )
        .map((link) => link.url),
    });
  }

  profile.certifications = [];
  for (const entry of asList(raw.certifications)) {
    const span = evidence(entry);
    if (span === null || !isRecord(entry)) continue;
    const name = ground(span, entry.name);
    if (!name) continue;
    const issuer = ground(span, entry.issuer);
    const dateRaw = ground(span, entry.issueDateRaw);
    const score = ground(span, entry.score);
    const [, iso, precision] = certificationExtras(dateRaw ?? '');
    profile.certifications.push({
      ordinal: profile.certifications.length,
      evidence: spans.serialize(span),
      name,
      issuer,
      issueDateRaw: dateRaw,
      issueDate: iso,
      issueDatePrecision: precision,
      score,
    });
  }

  profile.languages = [];
  for (const entry of asList(raw.languages)) {
    const span = evidence(entry);
    if (span === null || !isRecord(entry)) continue;
    const name = ground(span, entry.name);
    if (!name) continue;
    const proficiency = ground(span, entry.proficiencyRaw);
    const testName = ground(span, entry.testName);
    const testScore = ground(span, entry.testScore);
    const normalized = parseLanguages(span.text, span.start).find(
      (item) => pyCasefold(item.name) === pyCasefold(name),
    );
    profile.languages.push({
      ordinal: profile.languages.length,
      evidence: spans.serialize(span),
      name,
      proficiencyRaw: proficiency,
      cefr: (normalized?.cefr as CefrLevel | null | undefined) ?? null,
      testName,
      testScore,
    });
  }

  profile.skills.listed = [];
  for (const entry of asList(raw.listedSkills)) {
    const span = evidence(entry);
    if (span === null || !isRecord(entry)) continue;
    const name = ground(span, entry.name);
    if (name)
      profile.skills.listed.push({ name, evidence: spans.serialize(span) });
  }

  profile.additional = [];
  for (const group of asList(raw.additional)) {
    if (
      !isRecord(group) ||
      typeof group.code !== 'string' ||
      !ALLOWED_ADDITIONAL.has(group.code)
    ) {
      rejected = true;
      continue;
    }
    const items: ResumeProfileAdditional['items'] = [];
    for (const entry of asList(group.items)) {
      const span = evidence(entry);
      if (span === null || !isRecord(entry)) continue;
      const value = ground(span, entry.text);
      const dateRaw = ground(span, entry.rawDateRange);
      if (value)
        items.push({
          text: value,
          rawDateRange: dateRaw,
          evidence: spans.serialize(span),
        });
    }
    let heading: string | null =
      typeof group.heading === 'string' ? group.heading : null;
    const headingPosition = locateQuote(quoteSource, heading);
    if (headingPosition) {
      heading = text.slice(headingPosition.start, headingPosition.end);
      covered.push([headingPosition.start, headingPosition.end]);
    } else heading = null;
    profile.additional.push({
      code: group.code as AdditionalCode,
      heading,
      items,
    });
  }

  // Evidence windows may include unrelated source; only typed literal values count.
  for (const item of [...profile.experiences, ...profile.educations]) {
    const range = spans.range16(item.evidence);
    if (range === null || text.slice(range[0], range[1]) !== item.evidence.text)
      continue;
    const span: Span16 = {
      text: item.evidence.text,
      start: range[0],
      end: range[1],
    };
    const values: unknown[] = [];
    if ('companyName' in item) values.push(item.companyName, item.jobTitle);
    values.push(item.rawDateRange);
    if ('description' in item) values.push(item.description);
    if ('institutionName' in item)
      values.push(item.institutionName, item.degree, item.fieldOfStudy);
    for (const value of values) if (value) ground(span, value);
    if ('responsibilities' in item)
      for (const value of item.responsibilities) ground(span, value);
  }

  const evidenceOwners: Array<{ evidence: ProfileSpan } | null> = [
    profile.personal.fullName,
    profile.personal.headline,
    profile.personal.address,
    ...profile.personal.emails,
    ...profile.personal.phones,
    profile.sensitive.dateOfBirth,
    profile.sensitive.gender,
    profile.sensitive.maritalStatus,
    profile.sensitive.nationality,
    ...profile.personal.links.map((link) =>
      link.evidence ? { evidence: link.evidence } : null,
    ),
  ];
  for (const owner of evidenceOwners) {
    const span = owner?.evidence;
    const range = span ? spans.range16(span) : null;
    if (span && range && text.slice(range[0], range[1]) === span.text)
      covered.push(range);
  }

  const unmapped: ProfileSpan[] = [];
  let cursor = 0;
  covered.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [start, end] of covered) {
    if (start > cursor) unmapped.push(spans.span(cursor, start));
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) unmapped.push(spans.span(cursor, text.length));
  profile.source = {
    text,
    pages: (spans.pages ?? []).map((item) => ({ ...item })),
    unmapped,
  };
  if (unmapped.some((span) => pyStrip(span.text)))
    profile.quality.warnings.push('PROFILE_SOURCE_UNMAPPED');
  if (rejected && !profile.quality.warnings.includes(WARNING_UNGROUNDED))
    profile.quality.warnings.push(WARNING_UNGROUNDED);
}
