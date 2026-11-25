import { describe, expect, it } from '@jest/globals';
import {
  readResumeExperienceSummary,
  readResumeIntelligenceProductView,
} from './resume-intelligence-output.util';

describe('readResumeIntelligenceProductView', () => {
  it('returns the product-safe V2 view', () => {
    expect(
      readResumeIntelligenceProductView({
        intelligence: {
          version: '2',
          sections: [
            {
              code: 'experience',
              title: 'EXPERIENCE',
              text: 'Developer',
              evidence: [{ text: 'Developer', start: 0, end: 9, page: null }],
            },
          ],
          experiences: [
            {
              companyName: 'Example',
              jobTitle: 'Developer',
              startDate: '2024-01-01',
              endDate: null,
              isCurrent: true,
              description: 'Built APIs.',
              responsibilities: ['Built APIs.'],
              rawDateRange: 'Jan 2024 - Present',
              experienceMonths: 32,
              ordinal: 0,
              confidence: 0.95,
            },
          ],
          educations: [],
          experienceSummary: { summedMonths: 32, uniqueMonths: 32 },
        },
      }),
    ).toMatchObject({
      experienceSummary: { summedMonths: 32, uniqueMonths: 32 },
      experiences: [
        {
          rawDateRange: 'Jan 2024 - Present',
          responsibilities: ['Built APIs.'],
        },
      ],
    });
  });

  it('exposes only string warnings and defaults to none', () => {
    const base = {
      version: '2',
      sections: [],
      experiences: [],
      educations: [],
      experienceSummary: { summedMonths: 0, uniqueMonths: 0 },
    };
    expect(
      readResumeIntelligenceProductView({
        intelligence: {
          ...base,
          warnings: ['LLM_OUTPUT_UNGROUNDED_DROPPED', 7, null],
        },
      })?.warnings,
    ).toEqual(['LLM_OUTPUT_UNGROUNDED_DROPPED']);
    expect(
      readResumeIntelligenceProductView({ intelligence: base })?.warnings,
    ).toEqual([]);
  });

  it('returns null for malformed persisted output', () => {
    expect(
      readResumeIntelligenceProductView({
        intelligence: { version: '2', sections: [] },
      }),
    ).toBeNull();
  });

  it('reads the overlap-safe experience summary independently of product-view fields', () => {
    expect(
      readResumeExperienceSummary({
        intelligence: {
          version: '2',
          sections: 'malformed-but-irrelevant-here',
          experienceSummary: { summedMonths: 48, uniqueMonths: 30 },
        },
      }),
    ).toEqual({ summedMonths: 48, uniqueMonths: 30 });
    expect(
      readResumeExperienceSummary({
        intelligence: {
          version: '2',
          experienceSummary: { summedMonths: 24, uniqueMonths: 30 },
        },
      }),
    ).toBeNull();
  });
});
