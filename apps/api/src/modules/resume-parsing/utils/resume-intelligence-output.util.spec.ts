import { describe, expect, it } from '@jest/globals';
import { readResumeIntelligenceProductView } from './resume-intelligence-output.util';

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

  it('returns null for malformed persisted output', () => {
    expect(
      readResumeIntelligenceProductView({
        intelligence: { version: '2', sections: [] },
      }),
    ).toBeNull();
  });
});
