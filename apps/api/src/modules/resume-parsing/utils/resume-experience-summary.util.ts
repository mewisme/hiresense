import type {
  ResumeExperienceSummary,
  ResumeIntelligenceExperience,
} from '@hiresense/types';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})/;

function toMonthIndex(value: string | null): number | null {
  if (!value) return null;
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return year * 12 + (month - 1);
}

/**
 * Summarizes experience intervals from their dates. `summedMonths` counts
 * every included entry's inclusive months; `uniqueMonths` is the union of the
 * intervals, so overlapping or adjacent employment is never double-counted.
 * Current entries end at the reference month, ends are clamped to it, and
 * invalid, future or inverted intervals are skipped.
 */
export function summarizeResumeExperienceIntervals(
  experiences: readonly ResumeIntelligenceExperience[],
  referenceDate: string,
): ResumeExperienceSummary {
  const reference = toMonthIndex(referenceDate);
  if (reference === null)
    throw new RangeError('referenceDate must be a valid YYYY-MM-DD date');

  const intervals: Array<[number, number]> = [];
  let summedMonths = 0;
  for (const experience of experiences) {
    const start = toMonthIndex(experience.startDate);
    const rawEnd = experience.isCurrent
      ? reference
      : toMonthIndex(experience.endDate);
    if (start === null || rawEnd === null || start > reference) continue;
    const end = Math.min(rawEnd, reference);
    if (end < start) continue;
    intervals.push([start, end]);
    summedMonths += end - start + 1;
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let uniqueMonths = 0;
  let current: [number, number] | null = null;
  for (const [start, end] of intervals) {
    if (current && start <= current[1] + 1) {
      current[1] = Math.max(current[1], end);
      continue;
    }
    if (current) uniqueMonths += current[1] - current[0] + 1;
    current = [start, end];
  }
  if (current) uniqueMonths += current[1] - current[0] + 1;

  return { summedMonths, uniqueMonths };
}
