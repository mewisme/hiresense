import type {
  SkillAliasEntry,
  SkillDictionaryEntry,
} from '../../skills/skill-dictionary-matcher';
import { extractSkillDictionaryMatches } from '../../skills/skill-dictionary-matcher';
import { extractResumeEducations } from './resume-education';
import { extractResumeExperiences } from './resume-experience';
import {
  detectResumeLanguage,
  extractResumeIntelligence,
  segmentResumeSections,
  trimSpan,
} from './resume-rule-intelligence';

const REFERENCE = '2026-08-18';

const SKILLS: SkillDictionaryEntry[] = [
  { id: 'typescript', name: 'TypeScript', normalizedName: 'typescript' },
  { id: 'nestjs', name: 'NestJS', normalizedName: 'nestjs' },
  { id: 'postgresql', name: 'PostgreSQL', normalizedName: 'postgresql' },
  { id: 'docker', name: 'Docker', normalizedName: 'docker' },
];
const ALIASES: SkillAliasEntry[] = [
  { skillId: 'typescript', alias: 'ts' },
  { skillId: 'nestjs', alias: 'nest js' },
  { skillId: 'postgresql', alias: 'postgres' },
];

type Case = [string, string, number, number, string[]];
const CASES: Case[] = [
  [
    'english-full',
    'WORK EXPERIENCE\nBackend Developer\nABC Corp\nJan 2023 - Present\n- Built APIs with NestJS and TypeScript.\n\nEDUCATION\nExample University\nBachelor of Science in Computer Science\n2018 - 2022',
    1,
    1,
    ['typescript', 'nestjs'],
  ],
  [
    'vietnamese-full',
    'KINH NGHIỆM LÀM VIỆC\nLập trình viên Backend\nCông ty ABC\nTháng 1/2023 - Hiện tại\n- Sử dụng Postgres và Docker.\n\nHỌC VẤN\nĐại học Bách Khoa\nKỹ sư - Chuyên ngành Công nghệ thông tin\n2018 - 2023',
    1,
    1,
    ['postgresql', 'docker'],
  ],
  [
    'multiple-jobs',
    'EXPERIENCE\nSoftware Engineer\nCompany A\nJan 2020 - Dec 2021\nBackend Developer\nCompany B\nJan 2022 - Present\nEDUCATION\nUniversity A\n2016 - 2020',
    2,
    1,
    [],
  ],
  [
    'inline-job',
    'EXPERIENCE\nSoftware Engineer | Example Corp | Jun 2021 - Dec 2022\nEDUCATION\nExample University\n2017 - 2021',
    1,
    1,
    [],
  ],
  [
    'year-only',
    'EXPERIENCE\nBackend Developer\nABC Corp\n2022 - 2024\nEDUCATION\nUniversity A\n2018 - 2022',
    1,
    1,
    [],
  ],
  [
    'month-year',
    'EXPERIENCE\nBackend Developer\nABC Corp\n01/2022 - 08/2024\nEDUCATION\nUniversity A\n2018 - 2022',
    1,
    1,
    [],
  ],
  [
    'no-experience',
    'EDUCATION\nExample University\nBachelor of Science in Computer Science\n2018 - 2022',
    0,
    1,
    [],
  ],
  [
    'no-education',
    'EXPERIENCE\nBackend Developer\nABC Corp\n2022 - Present',
    1,
    0,
    [],
  ],
  [
    'project-dates-ignored',
    'PROJECTS\nHireSense\n2024 - 2025\nBuilt with TypeScript.\nEDUCATION\nExample University\n2018 - 2022',
    0,
    1,
    ['typescript'],
  ],
  [
    'graduation-only',
    'EDUCATION\nExample University\nBachelor of Computer Science\nExpected Graduation: Jun 2027',
    0,
    1,
    [],
  ],
  [
    'skill-aliases',
    'SKILLS\nTS, Nest JS, Postgres, Docker',
    0,
    0,
    ['typescript', 'nestjs', 'postgresql', 'docker'],
  ],
  [
    'empty-structured-sections',
    'SUMMARY\nBackend engineer focused on distributed systems.',
    0,
    0,
    [],
  ],
];

describe('resume-rule-intelligence', () => {
  it.each(CASES)(
    'regression case %s',
    (_name, text, experiences, educations, skills) => {
      expect(
        extractResumeExperiences(text, REFERENCE).experiences,
      ).toHaveLength(experiences);
      expect(extractResumeEducations(text).educations).toHaveLength(educations);
      const matches = extractSkillDictionaryMatches(text, SKILLS, ALIASES);
      expect(new Set(matches.map((skill) => skill.skillId))).toEqual(
        new Set(skills),
      );
    },
  );

  describe('segmentResumeSections', () => {
    it('returns sections, language and responsibilities for a bilingual CV', () => {
      const text =
        'PROFILE\nBackend engineer\n\nKINH NGHIỆM LÀM VIỆC\nBackend Developer\nCompany A\nJan 2023 - Present\n- Built APIs.\n- Tối ưu PostgreSQL.\n\nSKILLS\nTypeScript';
      const sections = segmentResumeSections(text);
      const experience = extractResumeExperiences(text, REFERENCE);
      expect(sections.map((section) => section.code)).toEqual([
        'summary',
        'experience',
        'skills',
      ]);
      expect(detectResumeLanguage(text)).toBe('mixed');
      expect(experience.experiences[0].responsibilities).toEqual([
        'Built APIs.',
        'Tối ưu PostgreSQL.',
      ]);
      expect(experience.experiences[0].rawDateRange).toBe('Jan 2023 - Present');
      for (const section of sections)
        expect(text.slice(section.start, section.end)).toBe(section.text);
    });

    it('keeps CRLF aliases and exact spans', () => {
      const text =
        '## I. WORK EXPERIENCE / KINH NGHIỆM ##\r\nBackend Developer | Acme Corp\r\n2020 - 2021\r\n- Built projects\r\n- Improved technical skills\r\nPlatform Engineer | Beta Corp\r\n2022 - 2024\r\n- Delivered projects\r\n• EDUCATION:\r\nUniversity A\r\nBachelor in Computing\r\n2014 - 2018';
      const sections = segmentResumeSections(text);
      expect(sections.map((section) => section.code)).toEqual([
        'experience',
        'education',
      ]);
      for (const section of sections)
        expect(text.slice(section.start, section.end)).toBe(section.text);
      const experiences = extractResumeExperiences(text, REFERENCE).experiences;
      expect(experiences.map((item) => item.companyName)).toEqual([
        'Acme Corp',
        'Beta Corp',
      ]);
      expect(experiences[0].responsibilities).toEqual([
        'Built projects',
        'Improved technical skills',
      ]);
      expect(experiences[1].responsibilities).toEqual(['Delivered projects']);
    });

    it('segments an inline heading with a header section', () => {
      const text =
        'Demo Name\r\nExperience: Software Engineer at Demo Soft 2023-2025\r\nSkills: Python, Go\r\n';
      const sections = segmentResumeSections(text);
      expect(sections.map((section) => section.code)).toEqual([
        'header',
        'experience',
      ]);
      expect(sections[1].title).toBe('Experience');
      expect(
        sections[1].text.startsWith('Software Engineer at Demo Soft'),
      ).toBe(true);
      expect(text.slice(sections[1].start, sections[1].end)).toBe(
        sections[1].text,
      );
      expect(sections[1].text).toContain('Skills: Python, Go');
    });

    it('returns a single "other" section without headings, and none for blank text', () => {
      const [only] = segmentResumeSections('  \n TypeScript \n');
      expect(only).toMatchObject({
        code: 'other',
        title: null,
        text: 'TypeScript',
      });
      expect(segmentResumeSections('  \n ')).toEqual([]);
    });

    it('trims spans to non-whitespace', () => {
      expect(trimSpan('ab  cd  ', 2, 8)).toEqual([4, 6, 'cd']);
    });
  });

  describe('detectResumeLanguage', () => {
    it('detects English and Vietnamese cases', () => {
      expect(detectResumeLanguage(CASES[0][1])).toBe('en');
      expect(detectResumeLanguage(CASES[1][1])).toBe('vi');
    });

    it('ignores Vietnamese proper names', () => {
      const text =
        'Nguyễn Văn An\nBackend Developer\n\nWORK EXPERIENCE\nABC Corp\n' +
        'Jan 2023 - Present\n- Built APIs with NestJS and TypeScript.\n\n' +
        'EDUCATION\nExample University\nBachelor of Science in Computer Science';
      expect(detectResumeLanguage(text)).toBe('en');
    });

    it('detects Vietnamese with and without diacritics', () => {
      const accented =
        'KINH NGHIỆM LÀM VIỆC\nNhân viên lập trình\nCông ty ABC\n' +
        '- Xây dựng và tối ưu hệ thống.\n\nHỌC VẤN\nĐại học Bách Khoa';
      const unaccented =
        'KINH NGHIEM LAM VIEC\nNhan vien lap trinh\nCong ty ABC\n' +
        '- Xay dung va toi uu he thong.\n\nHOC VAN\nDai hoc Bach Khoa\n' +
        'KY NANG\nMuc tieu: phat trien su nghiep';
      expect(detectResumeLanguage(accented)).toBe('vi');
      expect(detectResumeLanguage(unaccented)).toBe('vi');
    });

    it('reports bilingual documents as mixed', () => {
      const text =
        'WORK EXPERIENCE\nBackend Developer at ABC Corp, Jan 2023 - Present.\n' +
        'Built and designed APIs. Education: Bachelor at Example University.\n\n' +
        'KINH NGHIỆM LÀM VIỆC\nLập trình viên tại Công ty ABC. Xây dựng và ' +
        'tối ưu hệ thống.\nHỌC VẤN\nĐại học Bách Khoa, tốt nghiệp loại giỏi.';
      expect(detectResumeLanguage(text)).toBe('mixed');
    });

    it('uses whole words only', () => {
      expect(
        detectResumeLanguage(
          'A long presentation about presentation skills for presenters',
        ),
      ).toBeNull();
      expect(
        detectResumeLanguage(
          'Experience: Jan 2023 - Present at a large company in the city',
        ),
      ).toBe('en');
    });

    it('is undetermined for short or empty text', () => {
      expect(detectResumeLanguage('')).toBeNull();
      expect(detectResumeLanguage('Kinh nghiệm')).toBeNull();
    });
  });

  it('returns partial warnings for low-text resumes without inventing structure', () => {
    const result = extractResumeIntelligence(
      'TypeScript',
      REFERENCE,
      SKILLS,
      ALIASES,
    );
    expect(result.sections.map((section) => section.code)).toEqual(['other']);
    expect(new Set(result.skills.map((skill) => skill.skillId))).toEqual(
      new Set(['typescript']),
    );
    expect(result.experiences).toEqual([]);
    expect(result.educations).toEqual([]);
    expect(result.detectedLanguage).toBeNull();
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        'EXPERIENCE_SECTION_NOT_FOUND',
        'EDUCATION_SECTION_NOT_FOUND',
        'LANGUAGE_UNDETERMINED',
      ]),
    );
  });

  it('assembles months, skills and de-duplicated warnings for a full CV', () => {
    const result = extractResumeIntelligence(
      CASES[2][1],
      REFERENCE,
      SKILLS,
      ALIASES,
    );
    expect(result.experiences).toHaveLength(2);
    expect(result.summedExperienceMonths).toBe(24 + 56);
    expect(result.uniqueExperienceMonths).toBe(80);
    expect(new Set(result.warnings).size).toBe(result.warnings.length);
  });
});
