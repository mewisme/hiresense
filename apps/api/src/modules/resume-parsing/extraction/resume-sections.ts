/**
 * Port of apps/ai parsers/resume_sections.py. Offsets are UTF-16 indices into
 * the text passed in (see source-text.util.ts).
 */
import {
  collapseSpaces,
  pyCasefold,
  pyStrip,
  pyRegExp,
  splitLines,
  stripChars,
} from './source-text.util';

export const SECTION_HEADINGS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    summary: 'summary',
    'professional summary': 'summary',
    profile: 'summary',
    objective: 'summary',
    'career objective': 'summary',
    'mục tiêu nghề nghiệp': 'summary',
    'giới thiệu': 'summary',
    experience: 'experience',
    'work experience': 'experience',
    'professional experience': 'experience',
    'employment history': 'experience',
    employment: 'experience',
    'work history': 'experience',
    'career history': 'experience',
    'career journey': 'experience',
    'kinh nghiệm': 'experience',
    'kinh nghiệm làm việc': 'experience',
    'kinh nghiệm nghề nghiệp': 'experience',
    'quá trình công tác': 'experience',
    'quá trình làm việc': 'experience',
    'hành trình nghề nghiệp': 'experience',
    'lịch sử làm việc': 'experience',
    'kinh nghiệm nổi bật': 'experience',
    'giai đoạn đầu sự nghiệp': 'experience',
    education: 'education',
    'academic background': 'education',
    'academic history': 'education',
    'education background': 'education',
    'học vấn': 'education',
    'giáo dục': 'education',
    'trình độ học vấn': 'education',
    'quá trình học tập': 'education',
    skills: 'skills',
    'technical skills': 'skills',
    'core skills': 'skills',
    'kỹ năng': 'skills',
    projects: 'projects',
    'personal projects': 'projects',
    'dự án': 'projects',
    certifications: 'certifications',
    certificates: 'certifications',
    'chứng chỉ': 'certifications',
    languages: 'languages',
    language: 'languages',
    'ngôn ngữ': 'languages',
    awards: 'awards',
    achievements: 'awards',
    'thành tích': 'awards',
    'giải thưởng': 'awards',
    honors: 'awards',
    'honors and awards': 'awards',
    publications: 'publications',
    'bài báo': 'publications',
    'ấn phẩm': 'publications',
    'công trình nghiên cứu': 'publications',
    volunteering: 'volunteering',
    'volunteer experience': 'volunteering',
    'volunteer work': 'volunteering',
    'hoạt động tình nguyện': 'volunteering',
    'tình nguyện': 'volunteering',
    memberships: 'memberships',
    'professional memberships': 'memberships',
    affiliations: 'memberships',
    'thành viên': 'memberships',
    'extracurricular activities': 'extracurriculars',
    extracurriculars: 'extracurriculars',
    activities: 'extracurriculars',
    'hoạt động ngoại khóa': 'extracurriculars',
    'hoạt động': 'extracurriculars',
    interests: 'interests',
    hobbies: 'interests',
    'sở thích': 'interests',
    'sở thích cá nhân': 'interests',
    references: 'references',
    referees: 'references',
    'người giới thiệu': 'references',
    'người tham chiếu': 'references',
  }),
);

const HEADING_STRIP = ' \t#*_~`•●▪◦‣-–—=:[]()';
const ORDINAL_PREFIX = pyRegExp('^(?:\\d+|[ivxlcdm]+)[.)]\\s*');
const ALIAS_SPLIT = pyRegExp('[/|()\\[\\]–—-]+');

/** Recognize complete aliases only; normalization never changes source spans. */
export function recognizeResumeHeading(value: string): string | null {
  let normalized = pyStrip(pyCasefold(value.normalize('NFKC')));
  normalized = stripChars(normalized, HEADING_STRIP);
  normalized = normalized.replace(ORDINAL_PREFIX, '');
  normalized = stripChars(normalized, HEADING_STRIP);
  const aliases = normalized
    .split(ALIAS_SPLIT)
    .map((part) => pyStrip(collapseSpaces(part)));
  const codes = aliases
    .filter((alias) => alias)
    .map((alias) => SECTION_HEADINGS.get(alias) ?? null);
  if (!codes.length || codes.some((code) => code === null || code !== codes[0]))
    return null;
  return codes[0];
}

/**
 * Sections whose heading may carry its first content on the same line
 * ("Experience: Engineer at Acme 2023-2025"). Other codes keep requiring a
 * heading-only line so ordinary "Skills: Python, Go" prose is never split.
 */
export const INLINE_CONTENT_SECTION_CODES: ReadonlySet<string> = new Set([
  'experience',
  'education',
]);

export interface SectionHeading {
  code: string;
  title: string;
  /** Offset of the heading line. */
  lineStart: number;
  /**
   * Offset of the first body character: the next line for heading-only lines,
   * after the colon for inline ones.
   */
  bodyStart: number;
}

export function scanSectionHeadings(text: string): SectionHeading[] {
  const headings: SectionHeading[] = [];
  let offset = 0;
  for (const rawLine of splitLines(text, true)) {
    const line = rawLine.replace(/[\r\n]+$/u, '');
    const code = recognizeResumeHeading(line);
    if (code) {
      headings.push({
        code,
        title: pyStrip(line),
        lineStart: offset,
        bodyStart: offset + rawLine.length,
      });
    } else {
      const colon = line.indexOf(':');
      if (colon !== -1) {
        const prefix = line.slice(0, colon);
        const rest = line.slice(colon + 1);
        const inlineCode = pyStrip(rest)
          ? recognizeResumeHeading(prefix)
          : null;
        if (inlineCode && INLINE_CONTENT_SECTION_CODES.has(inlineCode)) {
          headings.push({
            code: inlineCode,
            title: pyStrip(prefix),
            lineStart: offset,
            bodyStart: offset + prefix.length + 1,
          });
        }
      }
    }
    offset += rawLine.length;
  }
  return headings;
}

/** Body lines plus absolute (UTF-16) line offsets of one heading's section. */
export type LocatedSection = [lines: string[], offsets: number[]];

/**
 * Body lines plus absolute line offsets for every heading of `code`. Each
 * heading owns the text up to the next heading of any kind, so repeated
 * sections stay separate and never borrow lines from their neighbours.
 */
export function locateSections(text: string, code: string): LocatedSection[] {
  const headings = scanSectionHeadings(text);
  const rawLines = splitLines(text, true);
  const lines = splitLines(text);
  const offsets: number[] = [];
  let position = 0;
  for (const raw of rawLines) {
    offsets.push(position);
    position += raw.length;
  }

  const sections: LocatedSection[] = [];
  headings.forEach((heading, index) => {
    if (heading.code !== code) return;
    const end =
      index + 1 < headings.length ? headings[index + 1].lineStart : text.length;
    const sectionLines: string[] = [];
    const sectionOffsets: number[] = [];
    for (let row = 0; row < lines.length; row += 1) {
      const lineOffset = offsets[row];
      if (lineOffset + rawLines[row].length <= heading.bodyStart) continue;
      if (lineOffset >= end) break;
      const skip = Math.max(0, heading.bodyStart - lineOffset);
      sectionLines.push(lines[row].slice(skip));
      sectionOffsets.push(lineOffset + skip);
    }
    sections.push([sectionLines, sectionOffsets]);
  });
  return sections;
}
