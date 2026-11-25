import {
  locateSections,
  recognizeResumeHeading,
  scanSectionHeadings,
} from './resume-sections';

describe('resume-sections', () => {
  it('recognizes complete finite aliases only', () => {
    for (const [value, code] of [
      ['## II. WORK EXPERIENCE / KINH NGHIỆM LÀM VIỆC ##', 'experience'],
      ['• EDUCATION:', 'education'],
      ['[HỌC VẤN] - (EDUCATION)', 'education'],
      ['１) ＳＫＩＬＬＳ', 'skills'],
      ['KINH NGHIỆM NỔI BẬT', 'experience'],
      ['Giai đoạn đầu sự nghiệp:', 'experience'],
      ['Built projects', null],
      ['Improved technical skills', null],
      ['Developer experience', null],
      ['Education and training', null],
      ['EXPERIENCE / EDUCATION', null],
      ['Kinh nghiệm nổi bật của tôi', null],
      ['Experience in Python', null],
      ['constructor', null],
      ['', null],
    ] as const) {
      expect(recognizeResumeHeading(value)).toBe(code);
    }
  });

  it('scans heading-only and inline experience/education headings', () => {
    const text =
      'Demo Name\r\nExperience: Software Engineer at Demo Soft 2023-2025\r\nSkills: Python, Go\r\nSKILLS\nGo';
    const headings = scanSectionHeadings(text);
    expect(headings.map((item) => [item.code, item.title])).toEqual([
      ['experience', 'Experience'],
      ['skills', 'SKILLS'],
    ]);
    expect(headings[0].lineStart).toBe('Demo Name\r\n'.length);
    expect(headings[0].bodyStart).toBe('Demo Name\r\nExperience:'.length);
    expect(text.slice(headings[0].bodyStart, headings[0].bodyStart + 9)).toBe(
      ' Software',
    );
  });

  it('does not split ordinary "Skills: ..." prose into a section', () => {
    expect(scanSectionHeadings('Skills: Python, Go\n')).toEqual([]);
  });

  it('locates every section of a code with absolute offsets', () => {
    const text =
      'EXPERIENCE\nJob A\n2020 - 2021\n\nEDUCATION\nUni\n2014 - 2018\n\nEXPERIENCE\nJob B\n2022 - 2023\n';
    const sections = locateSections(text, 'experience');
    expect(sections).toHaveLength(2);
    expect(sections[0][0]).toEqual(['Job A', '2020 - 2021', '']);
    expect(sections[1][0]).toEqual(['Job B', '2022 - 2023']);
    sections.forEach(([lines, offsets]) =>
      lines.forEach((line, index) => {
        expect(text.slice(offsets[index], offsets[index] + line.length)).toBe(
          line,
        );
      }),
    );
    expect(locateSections(text, 'skills')).toEqual([]);
  });

  it('starts inline section bodies after the colon', () => {
    const text = 'Education: Example University 2014 - 2018\nMore';
    const [[lines, offsets]] = locateSections(text, 'education');
    expect(lines[0]).toBe(' Example University 2014 - 2018');
    expect(offsets[0]).toBe('Education:'.length);
  });
});
