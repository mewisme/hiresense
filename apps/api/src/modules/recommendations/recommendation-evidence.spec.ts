import { describe, expect, it } from '@jest/globals';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  buildResumeRecommendationEvidence,
  jobIntelligenceSourceHash,
  sanitizeRecommendationText,
  validateRecommendationSourceQuote,
} from './recommendation-evidence';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';

const source = {
  title: 'Backend Engineer',
  summary: null,
  description: 'Build reliable APIs.',
  responsibilities: 'Design services and operate databases.',
  requirements: null,
};

describe('recommendation source evidence', () => {
  it('masks mixed contact/name headers without losing occupational spans or Unicode offsets', () => {
    const rawText =
      'Nguyễn An | Backend Engineer | an@example.com\r\nBuild APIs với PostgreSQL.\r\nPhone: +84 912 345 678';
    const doc = buildResumeRecommendationEvidence({ rawText });
    expect(doc.retrievalText).toContain('Backend Engineer');
    expect(doc.retrievalText).not.toMatch(/Nguyễn An|an@example.com|912 345/);
    const unit = doc.units.find((item) => item.text.includes('với'))!;
    expect(
      validateRecommendationSourceQuote(doc, unit.id, 'với PostgreSQL.'),
    ).toBe(true);
    expect(validateRecommendationSourceQuote(doc, unit.id, 'với MySQL.')).toBe(
      false,
    );
    expect(sanitizeRecommendationText(rawText).length).toBe(rawText.length);
  });
  it('removes repeated page names and bare portfolio domains while retaining mixed occupational titles', () => {
    const text =
      'Summary\n' +
      '\n'.repeat(50) +
      'Nguyễn An\nBackend Engineer · Hanoi, Vietnam · portfolio.example.com\n' +
      '\n'.repeat(50) +
      'Nguyễn An · Backend Engineer\nBuild reliable services.';
    const doc = buildResumeRecommendationEvidence({ rawText: text });
    expect(doc.retrievalText).not.toMatch(
      /Nguyễn An|Hanoi|Vietnam|portfolio\.example\.com/,
    );
    expect(doc.retrievalText).toContain('Backend Engineer');
    expect(doc.retrievalText).toContain('Build reliable services.');
  });
  it.each([
    'Registered Nurse | Critical Care',
    'English Teacher',
    'Executive Chef',
    'Journalist | Editor',
    'Giáo viên Tiếng Anh',
    'Supply Chain Planner',
  ])('preserves nontechnical occupational headers: %s', (title) => {
    expect(sanitizeRecommendationText(title, true)).toBe(title);
  });
  it.each(['Da Nang, Viet Nam', 'TP. Hồ Chí Minh', 'TP.Huế'])(
    'masks address variants without removing the adjoining occupation: %s',
    (address) => {
      const text = `Registered Nurse | ${address} | person@example.com`;
      const sanitized = sanitizeRecommendationText(text, true);
      expect(sanitized).toContain('Registered Nurse');
      expect(sanitized).not.toContain(address);
      expect(sanitized).not.toContain('person@example.com');
      expect(sanitized.length).toBe(text.length);
    },
  );
  it('does not manufacture CV evidence from parsed skills when raw text is absent', () => {
    expect(() =>
      buildResumeRecommendationEvidence({
        rawText: null,
        rawOutput: { skills: ['SQL'] },
      }),
    ).toThrow('source text');
  });
  it('splits long real-source spans at boundaries, each mapped to its original substring', () => {
    const doc = buildResumeRecommendationEvidence({
      rawText: 'Backend Engineer\n' + 'Build services. '.repeat(180),
    });
    expect(
      doc.units.every(
        (unit) =>
          unit.text.length <= 800 &&
          validateRecommendationSourceQuote(doc, unit.id, unit.text),
      ),
    ).toBe(true);
  });
  it('does not invent qualifications from absent requirements or include benefits sections', () => {
    const doc = buildJobRecommendationEvidence({
      ...source,
      description:
        'Build APIs.\nBenefits:\nFree lunch\nResponsibilities:\nOperate services.',
    });
    expect(doc.requirements).toEqual([]);
    expect(doc.retrievalText).not.toContain('Free lunch');
    expect(doc.retrievalText).toContain('Operate services.');
  });
  it('rejects stale/failed extracted requirements and accepts only text-backed successful ones', () => {
    const run = {
      status: 'SUCCEEDED',
      sourceHash: jobIntelligenceSourceHash(source),
      rawOutput: {
        skills: [
          {
            priority: 'REQUIRED',
            evidence: {
              sourceField: 'RESPONSIBILITIES',
              text: 'operate databases',
            },
          },
          {
            priority: 'REQUIRED',
            evidence: { sourceField: 'DESCRIPTION', text: 'Sell insurance' },
          },
        ],
      },
    };
    expect(
      buildJobRecommendationEvidence(source, run).requirements.map(
        (item) => item.text,
      ),
    ).toEqual(['Design services and operate databases.']);
    expect(
      buildJobRecommendationEvidence(source, { ...run, status: 'FAILED' })
        .requirements,
    ).toEqual([]);
    expect(
      buildJobRecommendationEvidence(source, { ...run, sourceHash: 'stale' })
        .requirements,
    ).toEqual([]);
  });
  it('preserves selected requirement backing, bounded context and full omission coverage', () => {
    const resume = buildResumeRecommendationEvidence({
      rawText:
        'Backend Engineer\n' +
        Array.from({ length: 100 }, (_, i) => `Build service ${i}.`).join('\n'),
    });
    const job = buildJobRecommendationEvidence({
      ...source,
      requirements: Array.from(
        { length: 50 },
        (_, i) => `Required skill ${i}.`,
      ).join('\n'),
    });
    const input = buildRecommendationPairRequest('p', 'j', resume, job);
    expect(input.resumeEvidence).toHaveLength(64);
    expect(input.jobEvidence.length).toBeLessThanOrEqual(32);
    expect(input.requirements).toHaveLength(8);
    expect(input.sourceCoverage.totalRequirements).toBe(50);
    expect(
      input.requirements.every((item) =>
        input.jobEvidence.some((unit) => unit.id === item.jobUnitId),
      ),
    ).toBe(true);
    const selectedBackingIds = new Set(
      input.requirements.map((unit) => unit.jobUnitId),
    );
    expect(
      input.jobEvidence
        .filter((unit) => unit.sourceField === 'requirements')
        .every((unit) => selectedBackingIds.has(unit.id)),
    ).toBe(true);
    const { inputHash, ...body } = input;
    expect(inputHash).toBe(recommendationHash(body));
    expect(recommendationHash({ z: 'Việt Nam', a: { y: 2, x: 1 } })).toBe(
      recommendationHash({ a: { x: 1, y: 2 }, z: 'Việt Nam' }),
    );
  });
  it('does not spend context twice on a responsibility already covered by a valid extraction', () => {
    const rawText =
      'Backend Engineer\nBuild reliable APIs.\nOperate services.\nEDUCATION\nResearch on medieval trade networks.';
    const document = buildResumeRecommendationEvidence({
      rawText,
      rawOutput: {
        intelligence: {
          version: '2',
          sections: [],
          educations: [],
          experienceSummary: { summedMonths: 12, uniqueMonths: 12 },
          experiences: [
            {
              companyName: null,
              jobTitle: 'Backend Engineer',
              startDate: '2025-01-01',
              endDate: null,
              isCurrent: true,
              description: 'Build reliable APIs.\nOperate services.',
              responsibilities: ['Build reliable APIs.'],
              rawDateRange: '2025-present',
              experienceMonths: 12,
              ordinal: 0,
              confidence: 1,
            },
          ],
        },
      },
    });
    const repeated = document.units.filter((unit) =>
      unit.text.includes('Build reliable APIs.'),
    );
    expect(repeated).toHaveLength(1);
    expect(
      validateRecommendationSourceQuote(
        document,
        repeated[0]!.id,
        'Build reliable APIs.',
      ),
    ).toBe(true);
    expect(document.retrievalText).toContain('Build reliable APIs.');
    expect(document.retrievalText).not.toContain('medieval trade');
    expect(
      document.units.some((unit) => unit.text.includes('medieval trade')),
    ).toBe(true);
  });
  it('preserves occupational telephone duties and explicit employment year ranges', () => {
    const text =
      'Nhận điện thoại đặt lịch, sắp xếp lịch cho khách.\n2019 - 2023\n08/2019 - 12/2021\nPhone: +84 912 345 678';
    const sanitized = sanitizeRecommendationText(text);
    expect(sanitized).toContain('Nhận điện thoại đặt lịch');
    expect(sanitized).toContain('2019 - 2023');
    expect(sanitized).toContain('08/2019 - 12/2021');
    expect(sanitized).not.toContain('912 345 678');
    expect(sanitized.length).toBe(text.length);
  });
});
