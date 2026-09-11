import { Injectable } from '@nestjs/common';

export const BASELINE_EXPERIENCE_MATCH_FORMULA_VERSION =
  'experience-minimum-v1';

export interface ResumeExperienceForMatching {
  experienceMonths: number | null;
}

export interface ResumeExperienceSummaryForMatching {
  summedMonths: number;
  uniqueMonths: number;
}

export type BaselineExperienceMonthsSource = 'ENTRY_SUM' | 'UNIQUE_INTERVALS';

export type BaselineExperienceMatchStatus =
  'NOT_REQUIRED' | 'UNKNOWN' | 'MISSING' | 'PARTIAL' | 'MET';

export interface BaselineExperienceMatchScore {
  formulaVersion: typeof BASELINE_EXPERIENCE_MATCH_FORMULA_VERSION;
  score: number | null;
  status: BaselineExperienceMatchStatus;
  requiredMinMonths: number | null;
  preferredMaxMonths: number | null;
  knownExperienceMonths: number;
  summedExperienceMonths: number;
  experienceMonthsSource: BaselineExperienceMonthsSource;
  quantifiedEntryCount: number;
  unknownEntryCount: number;
}

@Injectable()
export class BaselineExperienceMatchingService {
  score(
    requiredMinMonths: number | null,
    preferredMaxMonths: number | null,
    experiences: readonly ResumeExperienceForMatching[],
    summary?: ResumeExperienceSummaryForMatching | null,
  ): BaselineExperienceMatchScore {
    const quantified = experiences.filter(
      (experience): experience is { experienceMonths: number } =>
        experience.experienceMonths != null,
    );
    const entrySumMonths = quantified.reduce(
      (total, experience) => total + Math.max(0, experience.experienceMonths),
      0,
    );
    const knownExperienceMonths = summary?.uniqueMonths ?? entrySumMonths;
    const summedExperienceMonths = summary?.summedMonths ?? entrySumMonths;
    const experienceMonthsSource: BaselineExperienceMonthsSource = summary
      ? 'UNIQUE_INTERVALS'
      : 'ENTRY_SUM';
    const unknownEntryCount = experiences.length - quantified.length;
    const base = {
      formulaVersion: BASELINE_EXPERIENCE_MATCH_FORMULA_VERSION,
      requiredMinMonths,
      preferredMaxMonths,
      knownExperienceMonths,
      summedExperienceMonths,
      experienceMonthsSource,
      quantifiedEntryCount: quantified.length,
      unknownEntryCount,
    } as const;

    if (requiredMinMonths == null || requiredMinMonths <= 0)
      return { ...base, score: 100, status: 'NOT_REQUIRED' };
    if (knownExperienceMonths >= requiredMinMonths)
      return { ...base, score: 100, status: 'MET' };
    if (unknownEntryCount > 0)
      return { ...base, score: null, status: 'UNKNOWN' };
    if (knownExperienceMonths === 0)
      return { ...base, score: 0, status: 'MISSING' };

    return {
      ...base,
      score:
        Math.round((knownExperienceMonths / requiredMinMonths) * 10000) / 100,
      status: 'PARTIAL',
    };
  }
}
