/**
 * Port of apps/ai parsers/resume_intelligence.py: section segmentation,
 * language detection and the rule-based intelligence result. Offsets are
 * UTF-16 indices into the text passed in (see source-text.util.ts).
 */
import {
  extractSkillDictionaryMatches,
  type SkillAliasEntry,
  type SkillDictionaryEntry,
  type SkillDictionaryMatch,
} from '../../skills/skill-dictionary-matcher';
import { summarizeResumeExperienceIntervals } from '../utils/resume-experience-summary.util';
import {
  extractResumeEducations,
  type ParsedEducation,
} from './resume-education';
import {
  extractResumeExperiences,
  type ParsedExperience,
} from './resume-experience';
import type { IsoDate } from './resume-date';
import { scanSectionHeadings } from './resume-sections';
import {
  collapseSpaces,
  normalizeParserText,
  pyLstrip,
  pyRegExp,
  pyRstrip,
  pyStrip,
} from './source-text.util';

// Vietnamese markers are written with diacritics for readability but matched
// accent-insensitively (see `foldVietnamese`), so unaccented CVs still match.
export const VIETNAMESE_MARKERS: readonly string[] = [
  'kinh nghiệm',
  'học vấn',
  'kỹ năng',
  'công ty',
  'dự án',
  'chứng chỉ',
  'hiện tại',
  'tốt nghiệp',
  'yêu cầu',
  'bắt buộc',
  'ưu tiên',
  'trách nhiệm',
  'mô tả công việc',
  'tối thiểu',
  'làm việc',
  'mục tiêu',
  'ngôn ngữ',
  'nhân viên',
  'trưởng phòng',
  'đại học',
  'xây dựng',
  'phát triển',
  'quản lý',
  'lập trình',
  'sử dụng',
  'thực tập',
  'tối ưu',
  'thông tin cá nhân',
  'công nghệ thông tin',
  'số điện thoại',
  'địa chỉ',
  'ngày sinh',
];
export const ENGLISH_MARKERS: readonly string[] = [
  'experience',
  'education',
  'skill',
  'skills',
  'company',
  'project',
  'projects',
  'certification',
  'certifications',
  'present',
  'graduation',
  'graduated',
  'developer',
  'engineer',
  'requirements',
  'required',
  'preferred',
  'responsibilities',
  'job description',
  'minimum',
  'must have',
  'nice to have',
  'summary',
  'objective',
  'bachelor',
  'university',
  'built',
  'developed',
  'managed',
  'designed',
  'implemented',
  'years',
];
const VIETNAMESE_CHARS: ReadonlySet<string> = new Set([
  ...'ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ',
]);
/** Below this many alphabetic letters there is not enough text to judge. */
export const MIN_LANGUAGE_LETTERS = 30;
/** Marker hits (diacritic evidence included) each side needs to be reported. */
export const MIN_LANGUAGE_EVIDENCE = 2;
/**
 * The weaker language must hold at least this share of the combined evidence
 * before the document is reported as "mixed" instead of the dominant language.
 */
export const MIXED_MIN_SHARE = 0.25;

const COMBINING_MARKS = /\p{M}/gu;

function foldVietnamese(value: string): string {
  return value
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .normalize('NFC');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function compileMarkers(markers: readonly string[], fold: boolean): RegExp {
  const phrases = [
    ...new Set(
      markers.map((marker) =>
        escapeRegExp(
          fold ? foldVietnamese(marker.toLowerCase()) : marker.toLowerCase(),
        ),
      ),
    ),
  ].sort((a, b) => b.length - a.length);
  return pyRegExp(`(?<!\\w)(?:${phrases.join('|')})(?!\\w)`, 'g');
}

const VIETNAMESE_MARKER_PATTERN = compileMarkers(VIETNAMESE_MARKERS, true);
const ENGLISH_MARKER_PATTERN = compileMarkers(ENGLISH_MARKERS, false);

export interface ResumeSection {
  code: string;
  title: string | null;
  text: string;
  start: number;
  end: number;
}

export interface ResumeIntelligenceResult {
  detectedLanguage: 'vi' | 'en' | 'mixed' | null;
  sections: ResumeSection[];
  skills: SkillDictionaryMatch[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  summedExperienceMonths: number;
  uniqueExperienceMonths: number;
  warnings: string[];
}

export function extractResumeIntelligence(
  text: string,
  referenceDate: IsoDate,
  skills: SkillDictionaryEntry[],
  aliases: SkillAliasEntry[],
): ResumeIntelligenceResult {
  const sections = segmentResumeSections(text);
  const experiences = extractResumeExperiences(text, referenceDate);
  const educations = extractResumeEducations(text);
  const skillMatches = extractSkillDictionaryMatches(text, skills, aliases);
  const detectedLanguage = detectResumeLanguage(text);
  const warnings = [...experiences.warnings, ...educations.warnings];
  if (!sections.length) warnings.push('SECTIONS_NOT_FOUND');
  if (detectedLanguage === null) warnings.push('LANGUAGE_UNDETERMINED');

  return {
    detectedLanguage,
    sections,
    skills: skillMatches,
    experiences: experiences.experiences,
    educations: educations.educations,
    summedExperienceMonths: experiences.experiences.reduce(
      (sum, item) => sum + item.experienceMonths,
      0,
    ),
    uniqueExperienceMonths: calculateUniqueExperienceMonths(
      experiences.experiences,
      referenceDate,
    ),
    warnings: [...new Set(warnings)],
  };
}

export function segmentResumeSections(text: string): ResumeSection[] {
  const headings = scanSectionHeadings(text);

  if (!headings.length) {
    const stripped = pyStrip(text);
    if (!stripped) return [];
    const start = text.indexOf(stripped);
    return [
      {
        code: 'other',
        title: null,
        text: stripped,
        start,
        end: start + stripped.length,
      },
    ];
  }

  const sections: ResumeSection[] = [];
  const prefix = text.slice(0, headings[0].lineStart);
  if (pyStrip(prefix)) {
    const [start, end, value] = trimSpan(text, 0, headings[0].lineStart);
    sections.push({ code: 'header', title: null, text: value, start, end });
  }

  headings.forEach((heading, index) => {
    const bodyEnd =
      index + 1 < headings.length ? headings[index + 1].lineStart : text.length;
    const [start, end, value] = trimSpan(text, heading.bodyStart, bodyEnd);
    sections.push({
      code: heading.code,
      title: heading.title,
      text: value,
      start,
      end,
    });
  });

  return sections;
}

/**
 * Union of the experience month intervals (shared with the product-side
 * `summarizeResumeExperienceIntervals`, so both stay identical).
 */
export function calculateUniqueExperienceMonths(
  experiences: readonly ParsedExperience[],
  referenceDate: IsoDate,
): number {
  return summarizeResumeExperienceIntervals(
    experiences.map((item) => ({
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
    })),
    referenceDate,
  ).uniqueMonths;
}

/**
 * Classify the document language as "vi", "en", "mixed" or null.
 *
 * Evidence per language is the number of distinct whole-word markers, plus for
 * Vietnamese the density of diacritic letters. A few accented characters (for
 * example in a proper name) never count by themselves, and Vietnamese markers
 * match with or without diacritics. "mixed" requires substantial independent
 * evidence for both languages.
 */
export function detectResumeLanguage(
  text: string,
): 'vi' | 'en' | 'mixed' | null {
  const normalized = normalizeText(text);
  const letters = normalized.match(/\p{L}/gu)?.length ?? 0;
  if (letters < MIN_LANGUAGE_LETTERS) return null;

  let viScore = new Set(
    [...foldVietnamese(normalized).matchAll(VIETNAMESE_MARKER_PATTERN)].map(
      (match) => match[0],
    ),
  ).size;
  const enScore = new Set(
    [...normalized.matchAll(ENGLISH_MARKER_PATTERN)].map((match) => match[0]),
  ).size;

  let diacriticLetters = 0;
  for (const char of normalized)
    if (VIETNAMESE_CHARS.has(char)) diacriticLetters += 1;
  const diacriticRatio = diacriticLetters / letters;
  if (diacriticRatio >= 0.05) viScore += 3;
  else if (diacriticRatio >= 0.02 && diacriticLetters >= 5) viScore += 1;

  const viEnough = viScore >= MIN_LANGUAGE_EVIDENCE;
  const enEnough = enScore >= MIN_LANGUAGE_EVIDENCE;
  if (viEnough && enEnough) {
    if (Math.min(viScore, enScore) / (viScore + enScore) >= MIXED_MIN_SHARE)
      return 'mixed';
    return viScore > enScore ? 'vi' : 'en';
  }
  if (viEnough) return 'vi';
  if (enEnough) return 'en';
  return null;
}

export function trimSpan(
  text: string,
  start: number,
  end: number,
): [start: number, end: number, text: string] {
  const raw = text.slice(start, end);
  const left = raw.length - pyLstrip(raw).length;
  const right = pyRstrip(raw).length;
  const trimmedStart = start + left;
  const trimmedEnd = start + right;
  return [trimmedStart, trimmedEnd, text.slice(trimmedStart, trimmedEnd)];
}

function normalizeText(value: string): string {
  return collapseSpaces(normalizeParserText(value));
}
