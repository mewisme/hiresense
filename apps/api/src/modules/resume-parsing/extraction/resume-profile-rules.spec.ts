import { dateTokenPrecision } from './resume-date';
import {
  certificationExtras,
  degreeLevelFor,
  derive,
  employmentTypeFor,
  entryHeadText,
  extractSensitive,
  gpaFor,
  guessFullName,
  parseAdditional,
  parseLanguages,
  parseSkillList,
  rangePrecisions,
  splitBlocks,
  splitTrailingDate,
  type DeriveExperience,
} from './resume-profile-rules';

const REFERENCE = '2026-11-15';

function months(start: string, end: string): number {
  return (
    (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(end.slice(5, 7)) -
    Number(start.slice(5, 7)) +
    1
  );
}

function exp(
  start: string,
  end: string | null,
  current = false,
): DeriveExperience {
  const effective = current || end === null ? REFERENCE : end;
  return {
    startDate: start,
    endDate: end,
    isCurrent: current,
    experienceMonths: months(
      start,
      effective < REFERENCE ? effective : REFERENCE,
    ),
  };
}

describe('resume-profile-rules', () => {
  describe('employmentTypeFor', () => {
    it('maps keywords', () => {
      const cases: Record<string, string> = {
        'Software Engineer Intern': 'INTERNSHIP',
        'Thực tập sinh Backend': 'INTERNSHIP',
        'Trainee Analyst': 'INTERNSHIP',
        'Freelance Designer': 'FREELANCE',
        'Lập trình viên tự do': 'FREELANCE',
        'Part-time Tutor': 'PART_TIME',
        'Nhân viên bán thời gian': 'PART_TIME',
        Contractor: 'CONTRACT',
        'Hợp đồng 6 tháng': 'CONTRACT',
        'Volunteer Teacher': 'VOLUNTEER',
        'Hoạt động tình nguyện': 'VOLUNTEER',
        'Full-time Engineer': 'FULL_TIME',
        'Toàn thời gian': 'FULL_TIME',
      };
      for (const [title, expected] of Object.entries(cases))
        expect(employmentTypeFor(title, null)).toBe(expected);
    });

    it('returns null for none and respects word boundaries', () => {
      expect(employmentTypeFor('International Sales Manager', null)).toBeNull();
      expect(employmentTypeFor(null, null)).toBeNull();
      expect(
        employmentTypeFor('Developer', 'Jan 2020 - Present (Contract)'),
      ).toBe('CONTRACT');
    });
  });

  describe('degreeLevelFor', () => {
    it('matches the baseline education samples', () => {
      const cases: Array<[string | null, string | null]> = [
        ['Bachelor of Science', 'BACHELOR'],
        ['B.S. in Computer Science', 'BACHELOR'],
        ['Thạc sĩ Khoa học Máy tính', 'MASTER'],
        ['Cử nhân Công nghệ thông tin', 'BACHELOR'],
        ['PhD', 'DOCTORATE'],
        ['Tiến sĩ', 'DOCTORATE'],
        ['Cao đẳng', 'ASSOCIATE'],
        ['HIGH_SCHOOL', 'HIGH_SCHOOL'],
        ['Associate degree', 'ASSOCIATE'],
        ['Bachelor of Arts', 'BACHELOR'],
        ['Certificate of attendance', null],
        ['Short course', null],
        [null, null],
        ['', null],
      ];
      for (const [degree, expected] of cases)
        expect(degreeLevelFor(degree)).toBe(expected);
    });

    it('handles other levels', () => {
      expect(degreeLevelFor('MBA')).toBe('MASTER');
      expect(degreeLevelFor('Doctor of Philosophy')).toBe('DOCTORATE');
      expect(degreeLevelFor('Tốt nghiệp THPT')).toBe('HIGH_SCHOOL');
      expect(degreeLevelFor('Kỹ sư')).toBeNull();
    });
  });

  describe('gpaFor', () => {
    it('reads value and scale', () => {
      expect(gpaFor('Bachelor, GPA: 3.6/4.0')).toEqual({
        raw: '3.6/4.0',
        value: 3.6,
        scale: 4,
      });
    });

    it('reads values without scale and Vietnamese labels', () => {
      expect(gpaFor('CGPA 3,2')?.value).toBe(3.2);
      const vi = gpaFor('Điểm trung bình: 8.5/10');
      expect([vi?.value, vi?.scale]).toEqual([8.5, 10]);
      expect(gpaFor('GPA: 3.5')?.scale).toBeNull();
    });

    it('returns null when absent and nulls impossible values', () => {
      expect(gpaFor('No grade here')).toBeNull();
      const impossible = gpaFor('GPA 5/4');
      expect([impossible?.value, impossible?.scale]).toEqual([null, null]);
      expect(gpaFor('GPA 3/0')?.value).toBeNull();
    });
  });

  it('parses languages with CEFR, native and test scores', () => {
    const text =
      '- Tiếng Anh: IELTS 7.0\n- Tiếng Việt (Native)\nJapanese - JLPT N2, B1\nFrench';
    const entries = parseLanguages(text, 100);
    expect(entries.map((item) => item.name)).toEqual([
      'Tiếng Anh',
      'Tiếng Việt',
      'Japanese',
      'French',
    ]);
    const english = entries[0];
    expect([english.testName, english.testScore]).toEqual(['IELTS', '7.0']);
    expect(english.proficiencyRaw).toBe('IELTS 7.0');
    expect(entries[1].cefr).toBe('NATIVE');
    expect([
      entries[2].testName,
      entries[2].testScore,
      entries[2].cefr,
    ]).toEqual(['JLPT', '2', 'B1']);
    expect(entries[3].proficiencyRaw).toBeNull();
    const full = 'x'.repeat(100) + text;
    expect(full.slice(english.start, english.end)).toBe('Tiếng Anh: IELTS 7.0');
  });

  it('parses skill lists with groups, separators and dedupe', () => {
    const text =
      'Languages: Python, Go; Rust | python\n' +
      '• Databases: PostgreSQL (3 years, prod) · Redis\n' +
      'Frameworks:\n' +
      '- NestJS\n' +
      'x'.repeat(61);
    const entries = parseSkillList(text, 10);
    expect(entries.map((item) => item.name)).toEqual([
      'Python',
      'Go',
      'Rust',
      'PostgreSQL (3 years, prod)',
      'Redis',
      'NestJS',
    ]);
    const full = '.'.repeat(10) + text;
    for (const item of entries)
      expect(full.slice(item.start, item.end)).toBe(item.name);
  });

  it('parses additional sections, dates and a lone "other" section', () => {
    const awards = {
      code: 'awards',
      title: 'Awards',
      text: '- Best Student 2019 - 2020\nHackathon winner',
      start: 50,
    };
    const refs = {
      code: 'references',
      title: 'References',
      text: 'Mr. B - 0901234567',
      start: 200,
    };
    const skills = {
      code: 'skills',
      title: 'Skills',
      text: 'Python',
      start: 300,
    };
    const result = parseAdditional([skills, awards, refs]);
    expect(result.map((item) => item.code)).toEqual(['awards', 'references']);
    const first = result[0].items[0];
    expect(first.rawDateRange).toBe('2019 - 2020');
    expect(first.text).toBe('Best Student 2019 - 2020');
    expect(first.start).toBe(52);
    expect(
      parseAdditional([
        { code: 'other', title: null, text: 'everything', start: 0 },
      ]),
    ).toEqual([]);
  });

  it('extracts labelled sensitive values only', () => {
    const header =
      'Nguyen Van A\n' +
      'Ngày sinh: 01/02/1995 | Giới tính: Nam\n' +
      'Marital status: Single\nNationality - Vietnamese\n' +
      'Born in 1995';
    const found = extractSensitive(header, 5);
    expect(found.dateOfBirth?.value).toBe('01/02/1995');
    expect(found.gender?.value).toBe('Nam');
    expect(found.maritalStatus?.value).toBe('Single');
    expect(found.nationality?.value).toBe('Vietnamese');
    const full = '.'.repeat(5) + header;
    expect(full.slice(found.gender!.start, found.gender!.end)).toBe('Nam');
    expect(extractSensitive('Born in 1995', 0)).toEqual({});
    // CRLF line ends never leak into the value.
    expect(extractSensitive('Gender: Nam\r\nNext', 0).gender?.value).toBe(
      'Nam',
    );
  });

  describe('precision', () => {
    it('classifies tokens', () => {
      expect(dateTokenPrecision('2020')).toBe('YEAR');
      expect(dateTokenPrecision('15/03/2020')).toBe('DAY');
    });

    it('reports range precisions', () => {
      expect(rangePrecisions('2018 - Present')).toEqual(['YEAR', null]);
      expect(rangePrecisions('Jan 2020 - Dec 2022')).toEqual([
        'MONTH',
        'MONTH',
      ]);
      expect(rangePrecisions('nonsense')).toEqual([null, null]);
      expect(rangePrecisions(null)).toEqual([null, null]);
    });
  });

  describe('derive', () => {
    const gapMonths = (firstEnd: string, secondStart: string) =>
      derive(
        [exp('2018-01-01', firstEnd), exp(secondStart, '2023-12-01')],
        [],
        REFERENCE,
        0,
      ).careerGaps;

    it('detects a seven month gap', () => {
      const gaps = gapMonths('2020-12-01', '2021-08-01');
      expect(gaps).toEqual([{ from: '2021-01', to: '2021-07', months: 7 }]);
    });

    it('uses six months as the threshold and ignores five', () => {
      expect(gapMonths('2020-12-01', '2021-07-01')).toHaveLength(1);
      expect(gapMonths('2020-12-01', '2021-06-01')).toEqual([]);
    });

    it('finds gaps only between experiences', () => {
      expect(
        derive([exp('2025-01-01', null, true)], [], REFERENCE, 23).careerGaps,
      ).toEqual([]);
    });

    it('derives overlap, summed/unique months, degrees and dates', () => {
      const derived = derive(
        [
          exp('2020-01-01', '2021-12-01'),
          exp('2021-06-01', '2022-06-01'),
          exp('2023-01-01', null, true),
        ],
        [
          { degreeLevel: 'BACHELOR' },
          { degreeLevel: 'MASTER' },
          { degreeLevel: null },
        ],
        REFERENCE,
        61,
      );
      expect(derived.hasOverlappingExperiences).toBe(true);
      expect(derived.totalExperienceMonthsSummed).toBe(24 + 13 + 47);
      expect(derived.totalExperienceMonthsUnique).toBe(61);
      expect(derived.highestDegreeLevel).toBe('MASTER');
      expect(derived.earliestExperienceStart).toBe('2020-01-01');
      expect(derived.latestExperienceEnd).toBe('2026-11-15');
      expect(derived.referenceDate).toBe('2026-11-15');
      expect(derived.careerGaps).toHaveLength(1);
    });

    it('treats adjacent experiences as non-overlapping', () => {
      const derived = derive(
        [exp('2020-01-01', '2020-12-01'), exp('2021-01-01', '2021-12-01')],
        [],
        REFERENCE,
        24,
      );
      expect(derived.hasOverlappingExperiences).toBe(false);
      expect(derived.careerGaps).toEqual([]);
      expect(derived.highestDegreeLevel).toBeNull();
    });

    it('clamps future ends to the reference date', () => {
      const derived = derive(
        [exp('2026-01-01', '2027-12-01')],
        [],
        REFERENCE,
        11,
      );
      expect(derived.latestExperienceEnd).toBe('2026-11-15');
    });

    it('skips inverted intervals instead of producing negative gaps', () => {
      const derived = derive(
        [
          {
            startDate: '2022-01-01',
            endDate: '2020-01-01',
            isCurrent: false,
            experienceMonths: 0,
          },
          exp('2023-01-01', '2023-06-01'),
        ],
        [],
        REFERENCE,
        6,
      );
      expect(derived.careerGaps).toEqual([]);
      expect(derived.hasOverlappingExperiences).toBe(false);
    });
  });

  describe('fallback helpers', () => {
    it('guesses a short header name only', () => {
      const guess = guessFullName('\n  Nguyen Van A\nBackend', 10);
      expect(guess).toEqual({ fullName: 'Nguyen Van A', start: 13, end: 25 });
      expect(guessFullName('a@b.co\nNguyen', 0)).toBeNull();
      expect(guessFullName('One Two Three Four Five Six Seven', 0)).toBeNull();
    });

    it('splits blank-line separated blocks with offsets', () => {
      const text = 'First line\nsecond\n\n  - Second block\n';
      const blocks = splitBlocks(text, 7);
      expect(blocks.map((item) => item.text)).toEqual([
        'First line\nsecond',
        '- Second block',
      ]);
      expect(blocks[1].firstLine).toBe('Second block');
      expect(blocks[1].start).toBe(7 + text.indexOf('- Second'));
    });

    it('splits trailing dates and certification extras', () => {
      expect(splitTrailingDate('AWS Certified, Mar 2022')).toEqual({
        name: 'AWS Certified',
        raw: 'Mar 2022',
        iso: '2022-03-01',
        precision: 'MONTH',
      });
      expect(splitTrailingDate('Scrum Master 2019 - 2020')).toMatchObject({
        name: 'Scrum Master',
        raw: '2019 - 2020',
        iso: null,
      });
      expect(splitTrailingDate('Plain title').raw).toBeNull();
      expect(
        certificationExtras('Cert A\nIssuer\nScore: 90/100\nJun 2021'),
      ).toEqual(['Jun 2021', '2021-06-01', 'MONTH', '90/100']);
    });

    it('builds the entry head text for keyword hints', () => {
      const source =
        'Title\nCompany Ltd\nIntern | Acme\n2020 - 2021\n- Did work\nNext';
      const start = source.indexOf('2020');
      const head = entryHeadText(source, start, start + 11);
      expect(head).toBe('Company Ltd\nIntern | Acme\n2020 - 2021');
      expect(entryHeadText(source, null, null)).toBeNull();
      expect(entryHeadText('2020 - 2021', 0, 11)).toBe('2020 - 2021');
    });
  });
});
