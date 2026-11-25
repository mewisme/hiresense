import {
  extractResumeEducations,
  findGraduation,
  looksLikeDegree,
  parseDegreeField,
  parseEducationDate,
  parseEducationEvidenceBlock,
} from './resume-education';

const GROUNDED_EDUCATION =
  'EXPERIENCE\nBackend Developer | Acme Corp\nJan 2020 - Dec 2021\n' +
  'EDUCATION\nUniversity A\nBachelor in Computing\n2014 - 2018';

describe('resume-education', () => {
  it('extracts institution, degree, field and graduation range', () => {
    const text =
      'EDUCATION\nExample University\nBachelor of Science in Computer Science\n2018 - 2022';
    const result = extractResumeEducations(text);
    expect(result.educations).toHaveLength(1);
    const [item] = result.educations;
    expect(item.institutionName).toBe('Example University');
    expect(item.degree).toBe('Bachelor of Science');
    expect(item.fieldOfStudy).toBe('Computer Science');
    expect([item.startDate, item.endDate]).toEqual([
      '2018-01-01',
      '2022-12-01',
    ]);
    expect(item.confidence).toBe(0.95);
  });

  it('reads localized Vietnamese degree and field', () => {
    const text =
      'KINH NGHIỆM LÀM VIỆC\nLập trình viên Backend\nCông ty ABC\nTháng 1/2023 - Hiện tại\n\nHỌC VẤN\nĐại học Bách Khoa\nKỹ sư - Chuyên ngành Công nghệ thông tin\n2018 - 2023';
    const result = extractResumeEducations(text);
    expect(result.educations).toHaveLength(1);
    expect(result.educations[0].degree).toBe('Kỹ sư');
    expect(result.educations[0].fieldOfStudy).toBe('Công nghệ thông tin');
    expect(result.educations[0].confidence).toBe(0.95);
  });

  it('handles graduation-only entries and ignores undated sections', () => {
    const graduation = extractResumeEducations(
      'EDUCATION\nExample University\nBachelor of Computer Science\nExpected Graduation: Jun 2027',
    );
    expect(graduation.educations).toHaveLength(1);
    expect(graduation.educations[0].startDate).toBeNull();
    expect(graduation.educations[0].endDate).toBe('2027-06-01');

    expect(extractResumeEducations('hello').warnings).toEqual([
      'EDUCATION_SECTION_NOT_FOUND',
    ]);
    expect(
      extractResumeEducations('EDUCATION\nNo dates here').warnings,
    ).toEqual(['EDUCATION_DATE_NOT_FOUND']);
  });

  it('partitions two entries across disjoint layouts', () => {
    const a = [
      'University A',
      'Bachelor in Computing',
      '2014 - 2018',
      'GPA: 3.5',
    ];
    const b = [
      'University B',
      'Master in Physics',
      '2019 - 2021',
      '- Research B',
    ];
    const layouts: Array<[string[], string[]]> = [
      [a, b],
      [
        [a[2], a[0], a[1], a[3]],
        [b[2], b[0], b[1], b[3]],
      ],
      [a, [b[2], b[0], b[1], b[3]]],
      [
        [a[1], `${a[0]} | ${a[2]}`, a[3]],
        [b[1], `${b[0]} | ${b[2]}`, b[3]],
      ],
    ];
    for (const [first, second] of layouts) {
      const result = extractResumeEducations(
        `EDUCATION\n${[...first, ...second].join('\n')}`,
      );
      expect(result.educations).toHaveLength(2);
      const [one, two] = result.educations;
      expect([one.institutionName, one.degree, one.fieldOfStudy]).toEqual([
        'University A',
        'Bachelor',
        'Computing',
      ]);
      expect([two.institutionName, two.degree, two.fieldOfStudy]).toEqual([
        'University B',
        'Master',
        'Physics',
      ]);
      expect([one.startDate?.slice(0, 4), two.startDate?.slice(0, 4)]).toEqual([
        '2014',
        '2019',
      ]);
      expect([one.description, two.description]).toEqual([
        'GPA: 3.5',
        'Research B',
      ]);
      expect([one.ordinal, two.ordinal]).toEqual([0, 1]);
    }
  });

  it('does not borrow identity across entries', () => {
    const result = extractResumeEducations(
      'EDUCATION\n2014 - 2018\n2019 - 2021\nUniversity B\nMaster in Physics\nUniversity Without Dates',
    );
    expect(result.educations).toHaveLength(2);
    expect(result.educations[0].institutionName).toBeNull();
    expect(result.educations[0].degree).toBeNull();
    expect(result.warnings).toContain('EDUCATION_1_IDENTITY_NOT_FOUND');
    expect(result.educations[1].institutionName).toBe('University B');
    expect(looksLikeDegree('Database systems')).toBe(false);
  });

  it('exposes exact block spans and extracts every repeated section', () => {
    const [item] = extractResumeEducations(GROUNDED_EDUCATION).educations;
    expect(GROUNDED_EDUCATION.slice(item.blockStart!, item.blockEnd!)).toBe(
      'University A\nBachelor in Computing\n2014 - 2018',
    );

    const text =
      'HỌC VẤN\nExample University\nBachelor of Science\n2014 - 2018\n\n' +
      'KINH NGHIỆM\nEngineer | Alpha Corp\n2019 - 2021\n\n' +
      'EDUCATION\nSample College\nMaster of Science\n2021 - 2023\n';
    const result = extractResumeEducations(text);
    expect(result.educations.map((entry) => entry.institutionName)).toEqual([
      'Example University',
      'Sample College',
    ]);
    expect(result.educations.map((entry) => entry.ordinal)).toEqual([0, 1]);
  });

  it('extracts an inline education heading', () => {
    const text =
      'Education: Example University, Bachelor of Science 2014 - 2018\n';
    const result = extractResumeEducations(text);
    expect(result.educations).toHaveLength(1);
    expect(result.educations[0].blockStart).toBe('Education:'.length + 1);
  });

  it('caps educations at 30', () => {
    const entries = Array.from(
      { length: 40 },
      (_, index) => `University ${index}\n2000 - 2001`,
    ).join('\n');
    expect(
      extractResumeEducations(`EDUCATION\n${entries}`).educations,
    ).toHaveLength(30);
  });

  describe('helpers', () => {
    it('splits degree and field', () => {
      expect(
        parseDegreeField('Bachelor of Science in Computer Science'),
      ).toEqual(['Bachelor of Science', 'Computer Science']);
      expect(parseDegreeField('Cử nhân Chuyên ngành: Kinh tế')).toEqual([
        'Cử nhân',
        'Kinh tế',
      ]);
      expect(parseDegreeField('MBA Finance')).toEqual(['MBA', 'Finance']);
      expect(parseDegreeField('Certificate')).toEqual(['Certificate', null]);
      expect(parseDegreeField(' - ')).toEqual([null, null]);
    });

    it('finds graduation phrases and date-only lines', () => {
      const match = findGraduation('Expected Graduation: Jun 2027');
      expect(match?.date).toBe('Jun 2027');
      expect(parseEducationDate('2020')?.endDate).toBe('2020-12-01');
      expect(parseEducationDate('Graduated 2020')?.spanStart).toBe(0);
      expect(parseEducationDate('Example University')).toBeNull();
    });

    it('parses exactly one quoted entry', () => {
      const block = parseEducationEvidenceBlock(
        'Example University\nBachelor in Computing\n2014 - 2018\n- Honours',
      );
      expect(block?.institutionName).toBe('Example University');
      expect(block?.degree).toBe('Bachelor');
      expect(block?.description).toBe('Honours');
      expect(
        parseEducationEvidenceBlock(
          'University A\n2014 - 2018\nUniversity B\n2019 - 2021',
        ),
      ).toBeNull();
      expect(parseEducationEvidenceBlock('')).toBeNull();
      expect(
        parseEducationEvidenceBlock('Example University')?.startDate,
      ).toBeNull();
    });
  });
});
