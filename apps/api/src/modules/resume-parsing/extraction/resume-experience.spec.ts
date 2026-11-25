import {
  calculateExperienceMonths,
  extractResumeExperiences,
  looksLikeJobTitle,
} from './resume-experience';
import { calculateUniqueExperienceMonths } from './resume-rule-intelligence';
import { SourceOffsets } from './source-text.util';

const REFERENCE = '2026-08-18';

const SPLIT_CV =
  'Nguyễn Văn Ví Dụ\n' +
  'Backend Engineer\n\n' +
  'KINH NGHIỆM NỔI BẬT\n' +
  'Senior Engineer | Alpha Corp\n' +
  '2023 - nay\n' +
  '- Built payment APIs.\n\n' +
  'HỌC VẤN\n' +
  'Example University\n' +
  'Bachelor of Science\n' +
  '2014 - 2018\n\n' +
  'DỰ ÁN\n' +
  'Demo Project\n' +
  'Jan 2022 - Mar 2022\n' +
  '- During 2019 - 2021 the team iterated on the prototype.\n\n' +
  'GIAI ĐOẠN ĐẦU SỰ NGHIỆP\n' +
  'Software Engineer | Beta Ltd\n' +
  '2020 - 2023\n' +
  '- Maintained services.\n\n' +
  'Junior Developer | Gamma Studio\n' +
  '2018 - 2020\n' +
  '- Fixed defects.\n\n' +
  'KỸ NĂNG\n' +
  'Python\n';

describe('resume-experience', () => {
  it('keeps company and title from a multiline identity', () => {
    const text =
      'EXPERIENCE\nBackend Developer | ACME Corp\nJan 2023 - Present\n- Built APIs.\n';
    const result = extractResumeExperiences(text, REFERENCE);
    expect(result.experiences).toHaveLength(1);
    expect(result.experiences[0].jobTitle).toBe('Backend Developer');
    expect(result.experiences[0].companyName).toBe('ACME Corp');
    expect(result.experiences[0].responsibilities).toEqual(['Built APIs.']);
  });

  it('extracts identity from title/company lines before the date', () => {
    const text =
      'WORK EXPERIENCE\nBackend Developer\nABC Corp\nJan 2023 - Present\n- Built APIs with NestJS and TypeScript.\n';
    const [item] = extractResumeExperiences(text, REFERENCE).experiences;
    expect([item.jobTitle, item.companyName, item.confidence]).toEqual([
      'Backend Developer',
      'ABC Corp',
      0.95,
    ]);
    expect(item.isCurrent).toBe(true);
    expect(item.rawDateRange).toBe('Jan 2023 - Present');
    expect(item.experienceMonths).toBe(44);
  });

  it('reads the inline "title | company | dates" layout', () => {
    const text =
      'EXPERIENCE\nSoftware Engineer | Example Corp | Jun 2021 - Dec 2022\nEDUCATION\nExample University\n2017 - 2021';
    const [item] = extractResumeExperiences(text, REFERENCE).experiences;
    expect([item.jobTitle, item.companyName]).toEqual([
      'Software Engineer',
      'Example Corp',
    ]);
    expect(item.experienceMonths).toBe(19);
  });

  it('separates multiple jobs and uses year-only and numeric month formats', () => {
    const multiple = extractResumeExperiences(
      'EXPERIENCE\nSoftware Engineer\nCompany A\nJan 2020 - Dec 2021\nBackend Developer\nCompany B\nJan 2022 - Present\nEDUCATION\nUniversity A\n2016 - 2020',
      REFERENCE,
    );
    expect(multiple.experiences.map((item) => item.companyName)).toEqual([
      'Company A',
      'Company B',
    ]);
    expect(
      extractResumeExperiences(
        'EXPERIENCE\nBackend Developer\nABC Corp\n2022 - 2024',
        REFERENCE,
      ).experiences[0].experienceMonths,
    ).toBe(36);
    expect(
      extractResumeExperiences(
        'EXPERIENCE\nBackend Developer\nABC Corp\n01/2022 - 08/2024',
        REFERENCE,
      ).experiences[0].experienceMonths,
    ).toBe(32);
  });

  it('ignores dates outside the experience sections', () => {
    const text =
      'PROJECTS\nHireSense\n2024 - 2025\nBuilt with TypeScript.\nEDUCATION\nExample University\n2018 - 2022';
    const result = extractResumeExperiences(text, REFERENCE);
    expect(result.experiences).toEqual([]);
    expect(result.warnings).toEqual(['EXPERIENCE_SECTION_NOT_FOUND']);
  });

  it('reports a missing section and a missing date range', () => {
    expect(extractResumeExperiences('hello', REFERENCE).warnings).toEqual([
      'EXPERIENCE_SECTION_NOT_FOUND',
    ]);
    expect(
      extractResumeExperiences('EXPERIENCE\nDid things', REFERENCE).warnings,
    ).toEqual(['EXPERIENCE_DATE_RANGE_NOT_FOUND']);
  });

  describe('sections split across other headings', () => {
    it('extracts three jobs in order with exact spans', () => {
      const result = extractResumeExperiences(SPLIT_CV, REFERENCE);
      expect(result.experiences.map((item) => item.rawDateRange)).toEqual([
        '2023 - nay',
        '2020 - 2023',
        '2018 - 2020',
      ]);
      expect(result.experiences.map((item) => item.ordinal)).toEqual([0, 1, 2]);
      expect(result.experiences.map((item) => item.companyName)).toEqual([
        'Alpha Corp',
        'Beta Ltd',
        'Gamma Studio',
      ]);
      expect(result.experiences.map((item) => item.jobTitle)).toEqual([
        'Senior Engineer',
        'Software Engineer',
        'Junior Developer',
      ]);
      expect(result.experiences[0].isCurrent).toBe(true);
      for (const item of result.experiences) {
        expect(SPLIT_CV.slice(item.dateSpanStart!, item.dateSpanEnd!)).toBe(
          item.rawDateRange,
        );
      }
    });

    it('does not treat education, project or narrative dates as employment', () => {
      const raw = new Set(
        extractResumeExperiences(SPLIT_CV, REFERENCE).experiences.map(
          (item) => item.rawDateRange,
        ),
      );
      for (const value of ['2014 - 2018', 'Jan 2022 - Mar 2022', '2019 - 2021'])
        expect(raw.has(value)).toBe(false);
      expect(raw.size).toBe(3);
    });

    it('does not borrow identity from the previous section', () => {
      const text =
        'EXPERIENCE\nLead Engineer | Alpha Corp\n2022 - 2024\n' +
        '- Led the team of platform engineers.\n' +
        'Other Company Name\n\n' +
        'EDUCATION\nExample University\n2014 - 2018\n\n' +
        'EARLY CAREER\n2019 - 2020\n';
      const result = extractResumeExperiences(text, REFERENCE);
      expect(result.experiences.map((item) => item.rawDateRange)).toEqual([
        '2022 - 2024',
      ]);
    });
  });

  it('handles an inline experience heading with CRLF, emoji and Vietnamese text', () => {
    const text =
      'Nguyễn Văn Á 😀\r\n' +
      'Experience: Software Engineer at Công ty Đạt 2023-2025\r\n' +
      'Skills: Python, Go\r\n';
    const result = extractResumeExperiences(text, REFERENCE);
    expect(result.experiences).toHaveLength(1);
    const item = result.experiences[0];
    expect(item.rawDateRange).toBe('2023-2025');
    expect(text.slice(item.dateSpanStart!, item.dateSpanEnd!)).toBe(
      '2023-2025',
    );
    expect(item.jobTitle).toBe('Software Engineer');
    expect(item.companyName).toBe('Công ty Đạt');
    expect(item.ordinal).toBe(0);

    // Serialized offsets are code points: the emoji shifts them by one less
    // than the UTF-16 index.
    const offsets = new SourceOffsets(text);
    const start = offsets.toCodePoint(item.dateSpanStart!);
    const end = offsets.toCodePoint(item.dateSpanEnd!);
    expect(start).toBe(item.dateSpanStart! - 1);
    expect(offsets.slice(start, end)).toBe('2023-2025');
  });

  describe('tenure arithmetic', () => {
    it('sums to 36 and merges overlap to 30 months', () => {
      const text =
        'EXPERIENCE\nSoftware Engineer\nCompany A\nJan 2020 - Dec 2021\nBackend Developer\nCompany B\nJul 2021 - Jun 2022\n';
      const { experiences } = extractResumeExperiences(text, REFERENCE);
      expect(
        experiences.reduce((sum, item) => sum + item.experienceMonths, 0),
      ).toBe(36);
      expect(calculateUniqueExperienceMonths(experiences, REFERENCE)).toBe(30);
    });

    it('merges concurrent current jobs', () => {
      const text =
        'EXPERIENCE\nBackend Engineer\nCompany A\nJan 2024 - Present\nPlatform Engineer\nCompany B\nJul 2025 - Present\n';
      const { experiences } = extractResumeExperiences(text, REFERENCE);
      expect(experiences).toHaveLength(2);
      expect(experiences.every((item) => item.isCurrent)).toBe(true);
      expect(
        experiences.reduce((sum, item) => sum + item.experienceMonths, 0),
      ).toBeGreaterThan(
        calculateUniqueExperienceMonths(experiences, REFERENCE),
      );
      expect(calculateUniqueExperienceMonths(experiences, REFERENCE)).toBe(32);
    });

    it('never lets future or current-year ends inflate tenure', () => {
      const text =
        'EXPERIENCE\nSoftware Engineer | Acme\n2024 - 2030\nEDUCATION\nUniversity A\n2014 - 2018';
      const { experiences } = extractResumeExperiences(text, REFERENCE);
      expect(experiences[0].experienceMonths).toBe(32);
      expect(calculateUniqueExperienceMonths(experiences, REFERENCE)).toBe(32);

      const future = extractResumeExperiences(
        'EXPERIENCE\nSoftware Engineer | Acme\n2028 - 2030',
        REFERENCE,
      );
      expect(future.experiences).toEqual([]);
      expect(future.warnings).toContain('EXPERIENCE_1_INVALID_DATE_RANGE');
    });

    it('never produces negative months for inverted, zero or invalid intervals', () => {
      expect(calculateExperienceMonths('2024-05-01', '2024-01-01')).toBe(0);
      expect(calculateExperienceMonths('2024-05-01', '2024-05-01')).toBe(1);

      for (const range of ['2024 - 2020', '0000 - 2020', '2020/13 - 2021']) {
        const result = extractResumeExperiences(
          `EXPERIENCE\nSoftware Engineer | Acme\n${range}`,
          REFERENCE,
        );
        expect(result.experiences).toEqual([]);
      }

      const result = extractResumeExperiences(
        'EXPERIENCE\nSoftware Engineer | Acme\nJan 2020 - Jan 2020\nDev | Beta\n2027 - 2028',
        REFERENCE,
      );
      expect(result.experiences.map((item) => item.experienceMonths)).toEqual([
        1,
      ]);
      expect(result.warnings).toEqual(['EXPERIENCE_2_INVALID_DATE_RANGE']);
      expect(
        result.experiences.every((item) => item.experienceMonths >= 0),
      ).toBe(true);
      expect(
        calculateUniqueExperienceMonths(
          [
            {
              ...result.experiences[0],
              startDate: '2025-01-01',
              endDate: '2024-01-01',
              isCurrent: false,
            },
          ],
          REFERENCE,
        ),
      ).toBe(0);
    });
  });

  it('caps experiences at 50 and responsibilities at 50', () => {
    const jobs = Array.from(
      { length: 60 },
      (_, index) => `Dev ${index} | Co ${index}\nJan 2010 - Feb 2010`,
    ).join('\n');
    const result = extractResumeExperiences(`EXPERIENCE\n${jobs}`, REFERENCE);
    expect(result.experiences).toHaveLength(50);

    const bullets = Array.from({ length: 70 }, (_, index) => `- item ${index}`);
    const [item] = extractResumeExperiences(
      `EXPERIENCE\nDev | Co\n2020 - 2021\n${bullets.join('\n')}`,
      REFERENCE,
    ).experiences;
    expect(item.responsibilities).toHaveLength(50);
  });

  it('classifies job titles accent-insensitively where keywords are accented', () => {
    expect(looksLikeJobTitle('Lập trình viên')).toBe(true);
    expect(looksLikeJobTitle('Công ty ABC')).toBe(false);
  });
});
