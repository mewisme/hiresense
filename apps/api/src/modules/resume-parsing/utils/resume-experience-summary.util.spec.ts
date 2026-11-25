import { describe, expect, it } from '@jest/globals';
import type { ResumeIntelligenceExperience } from '@hiresense/types';
import { summarizeResumeExperienceIntervals } from './resume-experience-summary.util';

function experience(
  startDate: string,
  endDate: string | null,
  overrides: Partial<ResumeIntelligenceExperience> = {},
): ResumeIntelligenceExperience {
  return {
    companyName: 'Acme',
    jobTitle: 'Engineer',
    startDate,
    endDate,
    isCurrent: false,
    description: null,
    responsibilities: [],
    rawDateRange: '',
    experienceMonths: 999,
    ordinal: 0,
    confidence: 0.9,
    ...overrides,
  };
}

describe('summarizeResumeExperienceIntervals', () => {
  it('sums every interval but counts overlapping months once', () => {
    expect(
      summarizeResumeExperienceIntervals(
        [
          experience('2020-01-01', '2020-12-31'),
          experience('2020-06-01', '2020-12-31'),
        ],
        '2026-11-15',
      ),
    ).toEqual({ summedMonths: 19, uniqueMonths: 12 });
  });

  it('merges adjacent intervals and ignores input duration fields', () => {
    expect(
      summarizeResumeExperienceIntervals(
        [
          experience('2021-01-01', '2021-06-30', { experienceMonths: 1 }),
          experience('2021-07-01', '2021-12-31', { experienceMonths: 100 }),
        ],
        '2026-11-15',
      ),
    ).toEqual({ summedMonths: 12, uniqueMonths: 12 });
  });

  it('keeps disjoint intervals separate', () => {
    expect(
      summarizeResumeExperienceIntervals(
        [
          experience('2018-01-01', '2018-03-31'),
          experience('2020-01-01', '2020-02-29'),
        ],
        '2026-11-15',
      ),
    ).toEqual({ summedMonths: 5, uniqueMonths: 5 });
  });

  it('ends current entries at the reference month and clamps future ends', () => {
    expect(
      summarizeResumeExperienceIntervals(
        [
          experience('2026-01-01', null, { isCurrent: true }),
          experience('2026-09-01', '2030-01-01'),
        ],
        '2026-11-15',
      ),
    ).toEqual({ summedMonths: 11 + 3, uniqueMonths: 11 });
  });

  it('skips invalid, future, inverted and open non-current intervals', () => {
    expect(
      summarizeResumeExperienceIntervals(
        [
          experience('not-a-date', '2020-01-01'),
          experience('2027-01-01', '2027-06-01'),
          experience('2022-06-01', '2022-01-01'),
          experience('2022-02-30', '2022-03-01'),
          experience('2022-01-01', null),
        ],
        '2026-11-15',
      ),
    ).toEqual({ summedMonths: 0, uniqueMonths: 0 });
  });

  it('never reports more unique than summed months', () => {
    const result = summarizeResumeExperienceIntervals(
      [
        experience('2019-01-01', '2020-12-31'),
        experience('2019-06-01', '2019-08-31'),
        experience('2020-06-01', '2021-02-28'),
      ],
      '2026-11-15',
    );
    expect(result.uniqueMonths).toBeLessThanOrEqual(result.summedMonths);
    expect(result).toEqual({ summedMonths: 24 + 3 + 9, uniqueMonths: 26 });
  });

  it('rejects an invalid reference date', () => {
    expect(() => summarizeResumeExperienceIntervals([], 'today')).toThrow(
      RangeError,
    );
  });
});
