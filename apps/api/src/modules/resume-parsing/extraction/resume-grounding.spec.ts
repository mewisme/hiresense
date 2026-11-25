import type { ResumeProfileV2Request } from '@hiresense/types';
import { describe, expect, it } from '@jest/globals';
import {
  buildResponseFromLlm,
  buildResponseFromRuleBased,
  createGroundingSource,
  locateQuote,
  mergeSections,
  type IntelligenceBuild,
} from './resume-grounding';
import { buildProfile } from './resume-profile-builder';
import { extractResumeIntelligence } from './resume-rule-intelligence';
import { LayoutQuoteIndex } from './source-text.util';

const REFERENCE_DATE = '2026-11-17';

type Json = Record<string, unknown>;

function cpLength(text: string): number {
  return [...text].length;
}

/** Code-point offsets, as the remote contract specifies. */
function evidence(source: string, block: string) {
  const start = cpLength(source.slice(0, source.indexOf(block)));
  return {
    evidence_text: block,
    evidence_start: start,
    evidence_end: start + cpLength(block),
  };
}

function intelligence(
  text: string,
  data: Json,
  options: { fullApi: boolean; skills?: ResumeProfileV2Request['skills'] },
): IntelligenceBuild {
  const skills = options.skills ?? [];
  const source = createGroundingSource(text, REFERENCE_DATE, skills);
  const rule = extractResumeIntelligence(text, REFERENCE_DATE, skills, []);
  return buildResponseFromLlm(data, source, rule, options.fullApi);
}

describe('full-document intelligence grounding', () => {
  it('keeps late employment records and all responsibility text', () => {
    const bullets = Array.from(
      { length: 63 },
      (_, index) =>
        `- Responsibility ${String(index).padStart(2, '0')}: ${'source detail '.repeat(8)}`,
    );
    const blocks = Array.from(
      { length: 55 },
      (_, index) =>
        `Engineer ${String(index).padStart(2, '0')}\nCompany ${String(index).padStart(2, '0')}\n2020-2021\n` +
        (index === 54 ? bullets : ['- Built systems.']).join('\n'),
    );
    const text = `EXPERIENCE\n${blocks.join('\n')}`;
    const data = {
      experiences: blocks.map((block, index) => ({
        ...evidence(text, block),
        company_name: `Company ${String(index).padStart(2, '0')}`,
        job_title: `Engineer ${String(index).padStart(2, '0')}`,
        raw_date_range: '2020-2021',
        description: null,
        responsibilities: index === 54 ? bullets : ['- Built systems.'],
      })),
      skills: [],
      profile: {},
    };

    const api = intelligence(text, data, { fullApi: true });
    expect(api.experiences.map((item) => item.jobTitle)).toEqual(
      Array.from(
        { length: 55 },
        (_, index) => `Engineer ${String(index).padStart(2, '0')}`,
      ),
    );
    expect(api.experiences[54].responsibilities).toEqual(bullets);
    expect(api.experiences[54].description).toBe(bullets.join('\n'));
    expect(api.response.experiences[54].jobTitle).toBe('Engineer 54');
    expect(api.apiDocument).toBe(data);

    const local = intelligence(text, data, { fullApi: false });
    expect(local.experiences.map((item) => item.jobTitle)).not.toContain(
      'Engineer 54',
    );
    expect(local.apiDocument).toBeNull();
  });

  it('keeps every education record and its full description', () => {
    const description = `- ${'Detailed education evidence '.repeat(220)}`;
    const blocks = Array.from(
      { length: 35 },
      (_, index) =>
        `University ${String(index).padStart(2, '0')}\nBachelor of Computing\n2014-2018\n${description}`,
    );
    const text = `EDUCATION\n${blocks.join('\n')}`;
    const data = {
      educations: blocks.map((block, index) => ({
        ...evidence(text, block),
        institution_name: `University ${String(index).padStart(2, '0')}`,
        degree: 'Bachelor of Computing',
        field_of_study: null,
        start_date: null,
        end_date: null,
      })),
      skills: [],
      profile: {},
    };
    const result = intelligence(text, data, { fullApi: true });
    expect(result.educations.map((item) => item.institutionName)).toEqual(
      Array.from(
        { length: 35 },
        (_, index) => `University ${String(index).padStart(2, '0')}`,
      ),
    );
    expect(result.educations[34].description).toBe(description.slice(2));
    expect(result.response.educations[34].institutionName).toBe(
      'University 34',
    );
  });

  it('keeps job evidence from absorbing unrelated education', async () => {
    const first = 'Engineer A | Company A\n2020-2021\n- Built APIs.';
    const second = 'Engineer B | Company B\n2022-2023\n- Ran services.';
    const text = `${first}\n\nACADEMIC TRACK\nUniversity A\n2014-2018\n\n${second}`;
    const data = {
      experiences: [
        {
          ...evidence(text, first),
          company_name: 'Company A',
          job_title: 'Engineer A',
          raw_date_range: '2020-2021',
          description: null,
          responsibilities: ['- Built APIs.'],
        },
        {
          ...evidence(text, second),
          company_name: 'Company B',
          job_title: 'Engineer B',
          raw_date_range: '2022-2023',
          description: null,
          responsibilities: ['- Ran services.'],
        },
      ],
      skills: [],
      profile: {},
    };
    const build = intelligence(text, data, { fullApi: true });
    const source = createGroundingSource(text, REFERENCE_DATE, []);
    const profile = await buildProfile({
      request: { text, referenceDate: REFERENCE_DATE, skills: [], aliases: [] },
      text,
      offsets: source.offsets,
      build,
      extractSection: null,
      warnNotReady: false,
    });
    expect(profile.experiences.map((item) => item.evidence.text)).toEqual([
      first,
      second,
    ]);
    for (const item of profile.experiences)
      expect(
        [...text].slice(item.evidence.start!, item.evidence.end!).join(''),
      ).toBe(item.evidence.text);
  });

  it('does not inherit ambiguous rule keyword matches', () => {
    const result = intelligence(
      'PROFILE\nI go to school.',
      { skills: [], profile: {} },
      {
        fullApi: true,
        skills: [{ id: 'go-language', name: 'Go', normalizedName: 'go' }],
      },
    );
    expect(result.response.skills).toEqual([]);
  });

  it('accepts catalog skills only with exact, non-negated evidence', () => {
    const text = 'SKILLS\nI know Python well.\nNo experience with Java.';
    const skills = [
      { id: 'py', name: 'Python', normalizedName: 'python' },
      { id: 'jv', name: 'Java', normalizedName: 'java' },
    ];
    const result = intelligence(
      text,
      {
        skills: [
          {
            ...evidence(text, 'I know Python well.'),
            skill_id: 'py',
            matched_text: 'Python',
          },
          {
            ...evidence(text, 'No experience with Java.'),
            skill_id: 'jv',
            matched_text: 'Java',
          },
          {
            ...evidence(text, 'I know Python well.'),
            skill_id: 'unknown',
            matched_text: 'Python',
          },
        ],
        profile: {},
      },
      { fullApi: true, skills },
    );
    expect(result.response.skills.map((item) => item.skillId)).toEqual(['py']);
    expect(result.response.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
  });
});

describe('section labelling by first line', () => {
  const text = 'Nguyen Van A\nhello\n\nHOC VAN\nDH Bach Khoa\n\nDU AN\nApp X\n';
  const canonical = (code: string, block: string) => {
    const start = text.indexOf(block);
    return {
      code,
      title: null,
      text: block,
      start,
      end: start + block.length,
    };
  };
  const sections = [
    canonical('header', 'Nguyen Van A\nhello'),
    canonical('other', 'HOC VAN\nDH Bach Khoa'),
    canonical('experience', 'DU AN\nApp X'),
  ];
  const source = createGroundingSource(text, REFERENCE_DATE, []);

  it('labels an unlabelled canonical section by its exact first line', () => {
    const merged = mergeSections(
      sections,
      [{ code: 'education', title: null, starts_with: 'HOC VAN' }],
      source,
    );
    expect(merged.dropped).toBe(false);
    expect(merged.sections.map((section) => section.code)).toEqual([
      'header',
      'education',
      'experience',
    ]);
    expect(merged.sections[1].text).toBe('HOC VAN\nDH Bach Khoa');
  });

  it('ignores an anchor that is not in the source', () => {
    const merged = mergeSections(
      sections,
      [{ code: 'education', title: null, starts_with: 'KHONG CO' }],
      source,
    );
    expect(merged.dropped).toBe(true);
    expect(merged.sections.map((section) => section.code)).toEqual([
      'header',
      'other',
      'experience',
    ]);
  });

  it('does not relabel a section that already has a concrete code', () => {
    const merged = mergeSections(
      sections,
      [{ code: 'education', title: null, starts_with: 'DU AN' }],
      source,
    );
    expect(merged.sections[2].code).toBe('experience');
  });
});

describe('quote location', () => {
  it('uses code-point offsets after an emoji and rejects ambiguous repeats', () => {
    const text = '😀 Kinh nghiệm\nunknown\nKinh nghiệm\n';
    const source = createGroundingSource(text, REFERENCE_DATE, []);
    const second = cpLength(text.slice(0, text.lastIndexOf('Kinh nghiệm')));
    const located = locateQuote(
      source,
      'Kinh nghiệm',
      second,
      second + cpLength('Kinh nghiệm'),
    );
    expect(located).toEqual({
      start: text.lastIndexOf('Kinh nghiệm'),
      end: text.lastIndexOf('Kinh nghiệm') + 'Kinh nghiệm'.length,
    });
    // Without usable offsets a repeated quote is ambiguous.
    expect(locateQuote(source, 'Kinh nghiệm')).toBeNull();
    expect(locateQuote(source, 'Kinh nghiệm', 0, 5)).toBeNull();
    expect(locateQuote(source, 'unknown')).not.toBeNull();
    expect(locateQuote(source, '   ')).toBeNull();
  });

  it('with a layout index accepts whitespace-wrapped quotes and rejects ambiguous ones', () => {
    const text = 'Intro\nSenior\n\tEngineer at X\nSenior Engineer at Y\n';
    const plain = createGroundingSource(text, REFERENCE_DATE, []);
    const source = { ...plain, layout: new LayoutQuoteIndex(text) };
    const firstStart = text.indexOf('Senior\n');
    expect(locateQuote(source, 'Senior Engineer at X')).toEqual({
      start: firstStart,
      end: text.indexOf('X\n') + 1,
    });
    expect(locateQuote(source, 'Senior Engineer at Y')).toEqual({
      start: text.indexOf('Senior Engineer at Y'),
      end: text.indexOf('Y\n') + 1,
    });
    // Two normalized occurrences without verified offsets are ambiguous.
    expect(locateQuote(source, 'Senior Engineer')).toBeNull();
    // Case, hyphen and punctuation are never normalized.
    expect(locateQuote(source, 'senior engineer at X')).toBeNull();
    // Strict sources keep exact matching.
    expect(locateQuote(plain, 'Senior Engineer at X')).toBeNull();
  });
});

describe('PDF layout grounding', () => {
  function withLayout(text: string, skills: ResumeProfileV2Request['skills']) {
    return {
      ...createGroundingSource(text, REFERENCE_DATE, skills),
      layout: new LayoutQuoteIndex(text),
    };
  }

  it('keeps wrapped experience children from their own evidence and drops outside ones', () => {
    const text =
      'EXPERIENCE\nSenior\nEngineer | ABC   Corp\n2020-2021\n- Built\n  APIs.\n' +
      'Other\nPhantom Co\n';
    const source = withLayout(text, []);
    const rule = extractResumeIntelligence(text, REFERENCE_DATE, [], []);
    const built = buildResponseFromLlm(
      {
        experiences: [
          {
            evidence_text: 'Senior Engineer | ABC Corp 2020-2021 - Built APIs.',
            evidence_start: null,
            evidence_end: null,
            company_name: 'Phantom Co',
            job_title: 'Senior Engineer',
            raw_date_range: '2020-2021',
            description: null,
            responsibilities: ['- Built APIs.'],
          },
        ],
        skills: [],
        profile: {},
      },
      source,
      rule,
      true,
    );
    expect(built.experiences).toHaveLength(1);
    expect(built.experiences[0]).toMatchObject({
      companyName: null,
      jobTitle: 'Senior\nEngineer',
      responsibilities: ['- Built\n  APIs.'],
    });
    expect(built.response.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
  });

  it('stores source slices for skills and judges negation at the source position', () => {
    const text = 'Strong\n  Python   skills.\nNo\tJava.';
    const skills = [
      { id: 'py', name: 'Python', normalizedName: 'python' },
      { id: 'jv', name: 'Java', normalizedName: 'java' },
    ];
    const rule = extractResumeIntelligence(text, REFERENCE_DATE, [], []);
    const built = buildResponseFromLlm(
      {
        skills: [
          {
            evidence_text: 'Strong Python skills.',
            evidence_start: null,
            evidence_end: null,
            skill_id: 'py',
            matched_text: 'Python',
          },
          {
            evidence_text: 'No Java.',
            evidence_start: null,
            evidence_end: null,
            skill_id: 'jv',
            matched_text: 'Java',
          },
        ],
        profile: {},
      },
      withLayout(text, skills),
      rule,
      true,
    );
    expect(built.response.skills).toMatchObject([
      {
        skillId: 'py',
        matchedText: 'Python',
        evidenceText: 'Strong\n  Python   skills.',
      },
    ]);
    expect(built.response.skills).toHaveLength(1);
    expect(built.response.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
  });

  it('labels sections only from a unique anchor at the section start', () => {
    const text =
      'Nguyen Van A\nhello\n\nHOC VAN\nDH Bach Khoa\n\nDU AN\nApp X\n';
    const canonical = (code: string, block: string) => {
      const start = text.indexOf(block);
      return {
        code,
        title: null,
        text: block,
        start,
        end: start + block.length,
      };
    };
    const sections = [
      canonical('header', 'Nguyen Van A\nhello'),
      canonical('other', 'HOC VAN\nDH Bach Khoa'),
    ];
    const source = withLayout(text, []);
    const codes = (anchor: string) =>
      mergeSections(
        sections,
        [{ code: 'education', title: null, starts_with: anchor }],
        source,
      ).sections.map((section) => section.code);
    expect(codes('HOC\tVAN')).toEqual(['header', 'education']);
    // An anchor from the middle of a section never relabels it.
    expect(codes('DH Bach Khoa')).toEqual(['header', 'other']);
  });
});

describe('full-document profile grounding', () => {
  async function build(text: string, raw: Json, layout = false) {
    const length = cpLength(text);
    const request: ResumeProfileV2Request = {
      text,
      referenceDate: '2026-11-15',
      skills: [],
      aliases: [],
      pages: [{ page: 1, start: 0, end: length }],
    };
    const source = createGroundingSource(text, request.referenceDate, []);
    const rule = extractResumeIntelligence(text, request.referenceDate, [], []);
    const base = buildResponseFromRuleBased(rule, [...rule.warnings], source);
    return buildProfile({
      request,
      text,
      offsets: source.offsets,
      build: { ...base, llmUsed: true, apiDocument: { profile: raw } },
      // A section pass would be a defect on this path.
      extractSection: () => {
        throw new Error('extra call');
      },
      warnNotReady: false,
      layout: layout ? new LayoutQuoteIndex(text) : undefined,
    });
  }

  function ev(text: string, quote: string) {
    const start = cpLength(text.slice(0, text.indexOf(quote)));
    return {
      evidenceText: quote,
      evidenceStart: start,
      evidenceEnd: start + cpLength(quote),
    };
  }

  it('keeps long, late entries and maps unmapped source text', async () => {
    const summary = `Summary ${'long text '.repeat(700)}`;
    const highlights = Array.from(
      { length: 35 },
      (_, index) =>
        `Highlight ${String(index).padStart(2, '0')} ${'x'.repeat(2100)}`,
    );
    const project = `Project Alpha\n${highlights.join('\n')}`;
    const cert = 'Credential, Issuer, 2020, score 90';
    const language = 'English: IELTS 7.0 C1';
    const skill = 'Python';
    const extra = 'Volunteer at shelter';
    const unknown = 'Unclassified original content';
    const text = [
      'Alice Example',
      summary,
      project,
      cert,
      language,
      skill,
      extra,
      unknown,
    ].join('\n');

    const profile = await build(text, {
      header: {
        ...ev(text, 'Alice Example'),
        fullName: 'Alice Example',
        sensitive: {},
      },
      summary: { ...ev(text, summary), text: summary },
      projects: [{ ...ev(text, project), name: 'Project Alpha', highlights }],
      certifications: [
        {
          ...ev(text, cert),
          name: 'Credential',
          issuer: 'Issuer',
          issueDateRaw: '2020',
          score: '90',
        },
      ],
      languages: [
        {
          ...ev(text, language),
          name: 'English',
          proficiencyRaw: 'IELTS 7.0 C1',
          testName: 'IELTS',
          testScore: '7.0',
        },
      ],
      listedSkills: [{ ...ev(text, skill), name: skill }],
      additional: [
        {
          code: 'volunteering',
          heading: null,
          items: [{ ...ev(text, extra), text: extra }],
        },
      ],
    });

    expect(profile.source?.text).toBe(text);
    expect(profile.source?.pages[0].end).toBe(cpLength(text));
    expect(profile.summary?.text).toBe(summary);
    expect(profile.projects[0].evidence.text).toBe(project);
    expect(profile.projects[0].highlights).toEqual(highlights);
    expect(profile.certifications[0].issuer).toBe('Issuer');
    expect(profile.languages[0].cefr).toBe('C1');
    expect(profile.skills.listed[0].name).toBe(skill);
    expect(profile.additional[0].items[0].text).toBe(extra);
    expect(
      profile.source?.unmapped.some((span) => span.text.includes(unknown)),
    ).toBe(true);
    expect(profile.quality.warnings).toContain('PROFILE_SOURCE_UNMAPPED');
    for (const span of profile.source!.unmapped)
      expect([...text].slice(span.start!, span.end!).join('')).toBe(span.text);
  });

  it('requires and uses the correct offsets for repeated quotes (emoji-safe)', async () => {
    const text = '😀 Repeat\nunknown\nRepeat\n';
    const second = cpLength(text.slice(0, text.lastIndexOf('Repeat')));
    const profile = await build(text, {
      listedSkills: [
        {
          name: 'Repeat',
          evidenceText: 'Repeat',
          evidenceStart: second,
          evidenceEnd: second + 6,
        },
        { name: 'Repeat', evidenceText: 'Repeat' },
      ],
    });
    expect(profile.skills.listed).toHaveLength(1);
    expect(profile.skills.listed[0].evidence.start).toBe(second);
    expect(
      profile.source?.unmapped.some((span) => span.text.includes('Repeat')),
    ).toBe(true);
    expect(profile.quality.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
    for (const span of profile.source!.unmapped)
      expect([...text].slice(span.start!, span.end!).join('')).toBe(span.text);
  });

  it('retains every project entry', async () => {
    const projects = Array.from(
      { length: 45 },
      (_, index) => `Project number ${String(index).padStart(2, '0')}`,
    );
    const text = projects.join('\n');
    const profile = await build(text, {
      projects: projects.map((name) => ({
        ...ev(text, name),
        name,
        highlights: [],
      })),
    });
    expect(profile.projects.map((item) => item.name)).toEqual(projects);
  });

  it('grounds late contacts and sensitive fields and rejects invented ones', async () => {
    const text =
      `Profile\n${'Unclassified material.\n'.repeat(100)}` +
      'Alice Example\nDate of birth: 01/02/1995\na@example.com | 0901 234 567\n';
    const headerText = 'Alice Example\nDate of birth: 01/02/1995';
    const profile = await build(text, {
      header: {
        ...ev(text, headerText),
        fullName: 'Alice Example',
        sensitive: { dateOfBirth: '01/02/1995', gender: 'Invented' },
      },
    });
    expect(profile.personal.fullName?.value).toBe('Alice Example');
    expect(profile.sensitive.dateOfBirth?.value).toBe('01/02/1995');
    expect(profile.sensitive.gender).toBeNull();
    expect(profile.personal.emails[0].value).toBe('a@example.com');
    expect(profile.personal.phones[0].e164).toBe('+84901234567');
    expect(profile.source?.text).toBe(text);
  });

  it('grounds wrapped profile quotes to exact source slices in layout mode only', async () => {
    const text =
      'Alice\nExample\nSenior  Dev\n\nProject  Omega\n- Late\n  highlight\n\n' +
      'AWS Cert\nIssued by\nAmazon  Web\n\nTiếng Anh\n(IELTS\n7.0)\n\n' +
      'TypeScript\nand Go\n';
    const wrapped = (quote: string) => ({
      evidenceText: quote,
      evidenceStart: null,
      evidenceEnd: null,
    });
    const raw = {
      header: {
        ...wrapped('Alice Example Senior Dev'),
        fullName: 'Alice Example',
        headline: 'Senior Dev',
      },
      projects: [
        {
          ...wrapped('Project Omega - Late highlight'),
          name: 'Project Omega',
          highlights: ['- Late highlight'],
        },
      ],
      certifications: [
        {
          ...wrapped('AWS Cert Issued by Amazon Web'),
          name: 'AWS Cert',
          issuer: 'Amazon Web',
        },
      ],
      languages: [
        {
          ...wrapped('Tiếng Anh (IELTS 7.0)'),
          name: 'Tiếng Anh',
          testName: 'IELTS',
          testScore: '7.0',
        },
      ],
      listedSkills: [
        { ...wrapped('TypeScript and Go'), name: 'TypeScript and Go' },
      ],
    };
    const profile = await build(text, raw, true);
    expect(profile.personal.fullName?.value).toBe('Alice\nExample');
    expect(profile.personal.headline?.value).toBe('Senior  Dev');
    expect(profile.projects[0]).toMatchObject({
      name: 'Project  Omega',
      highlights: ['- Late\n  highlight'],
    });
    expect(profile.certifications[0].issuer).toBe('Amazon  Web');
    expect(profile.languages[0]).toMatchObject({
      testName: 'IELTS',
      testScore: '7.0',
    });
    expect(profile.skills.listed[0].name).toBe('TypeScript\nand Go');
    for (const span of [
      profile.personal.fullName?.evidence,
      profile.personal.headline?.evidence,
      profile.projects[0].evidence,
      profile.skills.listed[0].evidence,
    ]) {
      expect([...text].slice(span!.start!, span!.end!).join('')).toBe(
        span!.text,
      );
    }

    const strict = await build(text, raw);
    expect(strict.projects).toHaveLength(0);
    expect(strict.personal.fullName).toBeNull();
    expect(strict.quality.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
  });

  it('treats a null header as absence, not ungrounded output', async () => {
    const profile = await build('SKILLS\nPython', {
      header: {
        fullName: null,
        headline: null,
        addressLine: null,
        evidenceText: null,
        evidenceStart: null,
        evidenceEnd: null,
        sensitive: {
          dateOfBirth: null,
          gender: null,
          maritalStatus: null,
          nationality: null,
        },
      },
    });
    expect(profile.personal.fullName).toBeNull();
    expect(profile.quality.warnings).not.toContain(
      'LLM_OUTPUT_UNGROUNDED_DROPPED',
    );
  });

  it('derives a language level from its own named language in shared evidence', async () => {
    const text = 'English: C1\nFrench: B1';
    const profile = await build(text, {
      languages: [
        {
          name: 'French',
          proficiencyRaw: 'B1',
          testName: null,
          testScore: null,
          evidenceText: text,
          evidenceStart: 0,
          evidenceEnd: cpLength(text),
        },
      ],
    });
    expect(profile.languages[0]).toMatchObject({ name: 'French', cefr: 'B1' });
  });
});
