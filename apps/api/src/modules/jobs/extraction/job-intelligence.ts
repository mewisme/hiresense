/**
 * Deterministic job requirement extraction (no model calls).
 * Port of the former apps/ai parsers/job_intelligence.py.
 */
import type {
  JobIntelligenceDegree,
  JobIntelligenceEducationRequirement,
  JobIntelligenceExperienceRequirement,
  JobIntelligenceSkillRequirement,
  JobIntelligenceSourceField,
  JobIntelligenceTextRequirement,
  JobIntelligenceV1Response,
  JobRequirementPriority,
  JobTextRequirementKind,
} from '@hiresense/types';
import {
  buildSkillPattern,
  isNegatedMatch,
  normalizeMatchText,
  selectDictionaryCandidates,
} from '../../skills/skill-dictionary-matcher';
import type {
  SkillAliasEntry,
  SkillDictionaryEntry,
} from '../../skills/skill-dictionary-matcher';
import { detectDocumentLanguage } from './language-detector';

const WORD = '[\\p{L}\\p{N}_]';

const REQUIRED_MARKERS = [
  'must',
  'required',
  'requirement',
  'mandatory',
  'essential',
  'minimum',
  'at least',
  'yêu cầu',
  'bắt buộc',
  'cần có',
  'tối thiểu',
  'ít nhất',
  'requirements',
];
const PREFERRED_MARKERS = [
  'preferred',
  'nice to have',
  'plus',
  'bonus',
  'desirable',
  'advantage',
  'ưu tiên',
  'lợi thế',
  'điểm cộng',
  'khuyến khích',
];
const NOT_REQUIRED_MARKERS = [
  'not required',
  'not mandatory',
  'not essential',
  'not a must',
  'optional',
  'không bắt buộc',
  'không yêu cầu',
  'không nhất thiết',
  'tùy chọn',
  'không cần thiết',
  'không cần',
];
const DOMAIN_MARKERS = [
  'domain knowledge',
  'industry experience',
  'industry knowledge',
  'business domain',
  'lĩnh vực',
  'ngành nghề',
  'fintech',
  'banking',
  'e-commerce',
  'ecommerce',
  'healthcare',
];
const RESPONSIBILITY_HEADERS = new Set([
  'responsibilities',
  'key responsibilities',
  'what you will do',
  'your responsibilities',
  'trách nhiệm',
  'trách nhiệm công việc',
  'mô tả công việc',
  'công việc chính',
]);
const RESPONSIBILITY_STOP_HEADERS = new Set([
  'requirements',
  'qualifications',
  'skills',
  'required skills',
  'preferred qualifications',
  'benefits',
  'what we offer',
  'yêu cầu',
  'yêu cầu công việc',
  'kỹ năng',
  'quyền lợi',
]);

const EXPERIENCE_DURATION_PATTERN = new RegExp(
  `(?<!${WORD})(?<min>\\d{1,2})(?!\\d)\\s*(?:(?:-|–|—|to|đến)\\s*(?<max>\\d{1,2})(?!\\d)\\s*)?\\+?\\s*(?<unit>years?|yrs?|năm|months?|mos?|tháng)(?!${WORD})`,
  'giu',
);
const EXPERIENCE_SUFFIX_PATTERN = new RegExp(
  `^\\s*(?:of\\s+)?(?:(?:relevant|professional)\\s+)*(?:experience|kinh nghiệm)(?!${WORD})`,
  'iu',
);
const EXPERIENCE_PREFIX_PATTERN = new RegExp(
  `(?:experience|kinh nghiệm)(?!${WORD})\\s*(?::\\s*|of\\s+|at least\\s+|minimum\\s+|tối thiểu\\s+|ít nhất\\s+|từ\\s+)(?:(?:at least|minimum|tối thiểu|ít nhất|từ)\\s+)?$`,
  'iu',
);

const EDUCATION_LEVELS: ReadonlyArray<
  readonly [JobIntelligenceDegree, readonly string[]]
> = [
  ['DOCTORATE', ['doctorate', 'doctoral', 'phd', 'ph.d', 'tiến sĩ']],
  ['MASTER', ['master', 'm.sc', 'msc', 'mba', 'thạc sĩ']],
  [
    'BACHELOR',
    ['bachelor', 'b.sc', 'bsc', 'b.s.', 'cử nhân', 'kỹ sư', 'đại học'],
  ],
  ['ASSOCIATE', ['associate', 'cao đẳng']],
  [
    'HIGH_SCHOOL',
    ['high school', 'secondary school', 'trung học phổ thông', 'trung học'],
  ],
];

// Ambiguous English degree words are degrees only with degree syntax: a
// "Scrum Master" or "Associate Product Manager" is a role, not a requirement.
const AMBIGUOUS_DEGREE_PATTERNS: Record<string, string> = {
  master: "master(?:['’]?s)?\\s+(?:degree|of)",
  associate: "associate(?:['’]?s)?\\s+(?:degree|of)",
};

// Python str.splitlines() separators.
// eslint-disable-next-line no-control-regex -- intentional \x1c-\x1e separators
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;

type SourceEntry = readonly [JobIntelligenceSourceField, string];

export interface JobIntelligenceExtractionInput {
  title: string;
  summary?: string | null;
  description: string;
  requirements?: string | null;
  responsibilities?: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const markerPatterns = new Map<string, RegExp>();

function markerPattern(marker: string): RegExp {
  let pattern = markerPatterns.get(marker);
  if (!pattern) {
    const body = AMBIGUOUS_DEGREE_PATTERNS[marker] ?? escapeRegExp(marker);
    pattern = new RegExp(`(?<!${WORD})${body}(?!${WORD})`, 'u');
    markerPatterns.set(marker, pattern);
  }
  return pattern;
}

function containsMarker(normalized: string, markers: readonly string[]) {
  return markers.some((marker) => markerPattern(marker).test(normalized));
}

function findDegreeMarker(normalized: string, markers: readonly string[]) {
  return markers.find((marker) => markerPattern(marker).test(normalized));
}

function cleanLine(value: string): string {
  return value.replace(/^[\s•●▪◦‣\-–—*]+/u, '').trim();
}

function normalizeHeading(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function* cleanLines(value: string): Generator<string> {
  for (const raw of value.split(LINE_BREAK)) {
    const line = cleanLine(raw);
    if (line) yield line;
  }
}

function priorityRank(value: JobRequirementPriority): number {
  return { UNSPECIFIED: 0, PREFERRED: 1, REQUIRED: 2 }[value];
}

function detectPriority(value: string): JobRequirementPriority {
  const normalized = normalizeMatchText(value);
  const notRequired = containsMarker(normalized, NOT_REQUIRED_MARKERS);
  const required = containsMarker(normalized, REQUIRED_MARKERS) && !notRequired;
  const preferred = containsMarker(normalized, PREFERRED_MARKERS);
  if (required && !preferred) return 'REQUIRED';
  if (preferred && !required) return 'PREFERRED';
  return 'UNSPECIFIED';
}

function durationToMonths(value: number, unit: string): number {
  const normalized = normalizeMatchText(unit);
  return ['year', 'years', 'yr', 'yrs', 'năm'].includes(normalized)
    ? value * 12
    : value;
}

interface DurationMatch {
  min: number;
  max: number | null;
  unit: string;
}

/** Durations count only with direct experience context in the same clause. */
function* iterExperienceDurations(line: string): Generator<DurationMatch> {
  for (const match of line.matchAll(EXPERIENCE_DURATION_PATTERN)) {
    const groups = match.groups ?? {};
    const before =
      line
        .slice(0, match.index)
        .split(/[.!?;]/u)
        .pop() ?? '';
    const after =
      line.slice(match.index + match[0].length).split(/[.!?;]/u)[0] ?? '';
    if (
      EXPERIENCE_SUFFIX_PATTERN.test(after) ||
      EXPERIENCE_PREFIX_PATTERN.test(before)
    )
      yield {
        min: Number(groups.min),
        max: groups.max ? Number(groups.max) : null,
        unit: groups.unit ?? '',
      };
  }
}

function hasExperienceDuration(line: string): boolean {
  return !iterExperienceDurations(line).next().done;
}

function educationDegreeForLine(line: string): JobIntelligenceDegree | null {
  const normalized = normalizeMatchText(line);
  for (const [degree, markers] of EDUCATION_LEVELS)
    if (findDegreeMarker(normalized, markers) !== undefined) return degree;
  return null;
}

interface PreparedTerm {
  alias: string;
  pattern: RegExp;
}

interface PreparedSkill {
  skillId: string;
  name: string;
  canonical: RegExp | null;
  aliases: PreparedTerm[];
}

/**
 * Per-extraction precompiled dictionary: identical semantics to
 * extractSkillDictionaryMatches for a single line, without recompiling every
 * skill pattern for every line of the posting.
 */
class LineSkillMatcher {
  private readonly skills: PreparedSkill[];

  constructor(
    skills: readonly SkillDictionaryEntry[],
    aliases: readonly SkillAliasEntry[],
  ) {
    const aliasesBySkill = new Map<string, PreparedTerm[]>();
    for (const item of aliases) {
      const pattern = this.compile(item.alias);
      if (!pattern) continue;
      const list = aliasesBySkill.get(item.skillId) ?? [];
      list.push({ alias: item.alias, pattern });
      aliasesBySkill.set(item.skillId, list);
    }
    this.skills = skills.map((skill) => ({
      skillId: skill.id,
      name: skill.name,
      canonical: this.compile(skill.normalizedName || skill.name),
      aliases: aliasesBySkill.get(skill.id) ?? [],
    }));
  }

  match(line: string, allowNegated: boolean) {
    const normalized = normalizeMatchText(line);
    const matches: Array<{
      skillId: string;
      matchedText: string;
      confidence: number;
    }> = [];
    for (const skill of this.skills) {
      if (
        skill.canonical &&
        this.found(skill.canonical, normalized, allowNegated)
      ) {
        matches.push({
          skillId: skill.skillId,
          matchedText: skill.name,
          confidence: 1,
        });
        continue;
      }
      for (const alias of skill.aliases) {
        if (!this.found(alias.pattern, normalized, allowNegated)) continue;
        matches.push({
          skillId: skill.skillId,
          matchedText: alias.alias,
          confidence: 0.95,
        });
        break;
      }
    }
    return matches;
  }

  hasMatch(line: string, allowNegated: boolean): boolean {
    const normalized = normalizeMatchText(line);
    return this.skills.some(
      (skill) =>
        (skill.canonical &&
          this.found(skill.canonical, normalized, allowNegated)) ||
        skill.aliases.some((alias) =>
          this.found(alias.pattern, normalized, allowNegated),
        ),
    );
  }

  private compile(term: string): RegExp | null {
    const normalizedTerm = normalizeMatchText(term);
    return normalizedTerm ? buildSkillPattern(normalizedTerm) : null;
  }

  private found(pattern: RegExp, normalized: string, allowNegated: boolean) {
    pattern.lastIndex = 0;
    for (
      let match = pattern.exec(normalized);
      match;
      match = pattern.exec(normalized)
    )
      if (allowNegated || !isNegatedMatch(normalized, match.index)) return true;
    return false;
  }
}

function extractSkillRequirements(
  sources: readonly SourceEntry[],
  matcher: LineSkillMatcher,
): JobIntelligenceSkillRequirement[] {
  const best = new Map<string, JobIntelligenceSkillRequirement>();
  for (const [sourceField, value] of sources)
    for (const line of cleanLines(value)) {
      const priority = detectPriority(line);
      for (const match of matcher.match(line, true)) {
        const candidate: JobIntelligenceSkillRequirement = {
          skillId: match.skillId,
          matchedText: match.matchedText,
          priority,
          evidence: { sourceField, text: line },
          confidence: match.confidence,
        };
        const current = best.get(match.skillId);
        if (
          !current ||
          priorityRank(candidate.priority) > priorityRank(current.priority) ||
          (priorityRank(candidate.priority) ===
            priorityRank(current.priority) &&
            candidate.confidence > current.confidence)
        )
          best.set(match.skillId, candidate);
      }
    }
  return [...best.values()];
}

function extractExperienceRequirement(
  sources: readonly SourceEntry[],
): JobIntelligenceExperienceRequirement | null {
  let best: JobIntelligenceExperienceRequirement | null = null;
  const key = (item: JobIntelligenceExperienceRequirement) => [
    priorityRank(item.priority),
    item.minMonths,
    item.maxMonths || item.minMonths,
  ];
  for (const [sourceField, value] of sources)
    for (const line of cleanLines(value))
      for (const duration of iterExperienceDurations(line)) {
        const candidate: JobIntelligenceExperienceRequirement = {
          minMonths: durationToMonths(duration.min, duration.unit),
          maxMonths:
            duration.max === null
              ? null
              : durationToMonths(duration.max, duration.unit),
          priority: detectPriority(line),
          evidence: { sourceField, text: line },
          confidence: 0.95,
        };
        // Strictly greater keeps the first of equal candidates, like max().
        if (!best || compareKeys(key(candidate), key(best)) > 0)
          best = candidate;
      }
  return best;
}

function compareKeys(left: number[], right: number[]): number {
  for (let index = 0; index < left.length; index += 1) {
    const delta = left[index]! - right[index]!;
    if (delta !== 0) return delta;
  }
  return 0;
}

function extractEducationRequirement(
  sources: readonly SourceEntry[],
): JobIntelligenceEducationRequirement | null {
  let best: {
    rank: number;
    value: JobIntelligenceEducationRequirement;
  } | null = null;
  const reversed = [...EDUCATION_LEVELS].reverse();
  for (const [sourceField, value] of sources)
    for (const line of cleanLines(value)) {
      const normalized = normalizeMatchText(line);
      for (const [index, [degree, markers]] of reversed.entries()) {
        const marker = findDegreeMarker(normalized, markers);
        if (marker === undefined) continue;
        const candidate = {
          rank: index + 1,
          value: {
            minimumDegree: degree,
            rawDegree: marker,
            priority: detectPriority(line),
            evidence: { sourceField, text: line },
            confidence: 0.95,
          } satisfies JobIntelligenceEducationRequirement,
        };
        if (
          !best ||
          compareKeys(
            [priorityRank(candidate.value.priority), candidate.rank],
            [priorityRank(best.value.priority), best.rank],
          ) > 0
        )
          best = candidate;
        break;
      }
    }
  return best?.value ?? null;
}

function extractTextRequirements(
  sources: readonly SourceEntry[],
  matcher: LineSkillMatcher,
): JobIntelligenceTextRequirement[] {
  const values: JobIntelligenceTextRequirement[] = [];
  const seen = new Set<string>();
  const append = (
    kind: JobTextRequirementKind,
    sourceField: JobIntelligenceSourceField,
    textValue: string,
    priority: JobRequirementPriority,
    confidence: number,
  ) => {
    const key = JSON.stringify([kind, sourceField, textValue]);
    if (seen.has(key)) return;
    seen.add(key);
    values.push({
      kind,
      text: textValue,
      priority,
      evidence: { sourceField, text: textValue },
      confidence,
    });
  };

  for (const [sourceField, value] of sources) {
    let responsibilityMode = sourceField === 'RESPONSIBILITIES';
    for (const line of cleanLines(value)) {
      const heading = normalizeHeading(line);
      if (
        sourceField === 'DESCRIPTION' &&
        RESPONSIBILITY_HEADERS.has(heading)
      ) {
        responsibilityMode = true;
        continue;
      }
      if (
        sourceField === 'DESCRIPTION' &&
        RESPONSIBILITY_STOP_HEADERS.has(heading)
      ) {
        responsibilityMode = false;
        continue;
      }
      if (responsibilityMode) {
        append('RESPONSIBILITY', sourceField, line, 'UNSPECIFIED', 0.95);
        continue;
      }
      const priority = detectPriority(line);
      if (priority === 'UNSPECIFIED' && sourceField !== 'REQUIREMENTS')
        continue;
      if (hasExperienceDuration(line)) continue;
      if (educationDegreeForLine(line) !== null) continue;
      if (matcher.hasMatch(line, false)) continue;
      const normalized = normalizeMatchText(line);
      const kind: JobTextRequirementKind = DOMAIN_MARKERS.some((marker) =>
        normalized.includes(marker),
      )
        ? 'DOMAIN'
        : 'UNMAPPED';
      append(kind, sourceField, line, priority, 0.75);
    }
  }
  return values;
}

export function extractJobIntelligence(
  input: JobIntelligenceExtractionInput,
  skills: readonly SkillDictionaryEntry[],
  aliases: readonly SkillAliasEntry[],
): JobIntelligenceV1Response {
  const sources: SourceEntry[] = [
    ['TITLE', input.title || ''],
    ['SUMMARY', input.summary || ''],
    ['DESCRIPTION', input.description || ''],
    ['REQUIREMENTS', input.requirements || ''],
    ['RESPONSIBILITIES', input.responsibilities || ''],
  ];
  const combinedText = sources
    .map(([, value]) => value)
    .filter((value) => value.trim())
    .join('\n');
  const candidates = selectDictionaryCandidates(
    sources.flatMap(([, value]) =>
      [...cleanLines(value)].map((line) => normalizeMatchText(line)),
    ),
    skills,
    aliases,
  );
  const matcher = new LineSkillMatcher(candidates, aliases);
  const matchedSkills = extractSkillRequirements(sources, matcher);
  const softSkillIds = new Set(
    skills.filter((skill) => skill.isSoft).map((skill) => skill.id),
  );
  const skillRequirements = matchedSkills.filter(
    (item) => !softSkillIds.has(item.skillId),
  );
  // Soft skills are traits, not measurable requirements: no priority.
  const softSkills = matchedSkills
    .filter((item) => softSkillIds.has(item.skillId))
    .map(({ priority: _priority, ...item }) => item);
  const experience = extractExperienceRequirement(sources);
  const education = extractEducationRequirement(sources);
  const textRequirements = extractTextRequirements(sources, matcher);
  const detectedLanguage = detectDocumentLanguage(combinedText);
  const warnings: string[] = [];
  if (detectedLanguage === null) warnings.push('LANGUAGE_UNDETERMINED');
  if (
    skillRequirements.length === 0 &&
    softSkills.length === 0 &&
    !experience &&
    !education &&
    textRequirements.length === 0
  )
    warnings.push('REQUIREMENTS_NOT_FOUND');
  return {
    version: '1',
    detectedLanguage,
    skills: skillRequirements,
    softSkills,
    experience,
    education,
    textRequirements,
    warnings,
  };
}
