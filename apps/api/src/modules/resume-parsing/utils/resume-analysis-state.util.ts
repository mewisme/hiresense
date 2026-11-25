import type {
  ResumeAnalysisPart,
  ResumeAnalysisProgress,
  ResumeAnalysisStage,
  ResumeAnalysisState,
} from '@hiresense/types';

const PROGRESS_STAGES: readonly ResumeAnalysisStage[] = [
  'READING',
  'ANALYZING',
  'SAVING',
];

const PROGRESS_PARTS: readonly ResumeAnalysisPart[] = [
  'STRUCTURE',
  'EXPERIENCE',
  'SKILLS',
  'PROFILE',
  'EXTRA',
];

/** Validates the stored stage/percent pair; unknown or partial values yield null. */
export function readProgress(
  stage: string | null | undefined,
  percent: number | null | undefined,
  parts: readonly string[] | null | undefined = [],
  counts: unknown = {},
): ResumeAnalysisProgress | null {
  if (stage == null || percent == null) return null;
  if (!PROGRESS_STAGES.includes(stage as ResumeAnalysisStage)) return null;
  // Completion order is kept (it is the streaming order); unknowns and repeats drop.
  const completedParts = [...new Set(parts ?? [])].filter(
    (part): part is ResumeAnalysisPart =>
      PROGRESS_PARTS.includes(part as ResumeAnalysisPart),
  );
  const partCounts: Partial<Record<ResumeAnalysisPart, number>> = {};
  if (counts && typeof counts === 'object' && !Array.isArray(counts)) {
    for (const part of completedParts) {
      const value = (counts as Record<string, unknown>)[part];
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0)
        partCounts[part] = value;
    }
  }
  return {
    stage: stage as ResumeAnalysisStage,
    percent: Math.min(100, Math.max(0, percent)),
    completedParts,
    partCounts,
  };
}

export interface LatestResumeParseRunSummary {
  id: bigint;
  resumeVersionId: bigint;
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  progressStage?: string | null;
  progressPercent?: number | null;
  progressParts?: string[] | null;
  progressCounts?: unknown;
  profiles: Array<{ id: bigint }>;
}

export interface ParseRunRef {
  id: bigint;
  createdAt: Date;
}

/** True when `candidate` was created after `reference` (id breaks ties). */
export function isNewerParseRun(
  candidate: ParseRunRef,
  reference: ParseRunRef,
): boolean {
  const diff = candidate.createdAt.getTime() - reference.createdAt.getTime();
  return diff > 0 || (diff === 0 && candidate.id > reference.id);
}

export interface ResumeAnalysisStateOptions {
  /** An in-flight run the recovery policy would fail, so it can be requested again. */
  stale?: boolean;
  /** The run the application's profile and score are pinned to. */
  pinnedRun?: ParseRunRef | null;
  /** The latest succeeded run of the resume version that has a stored profile. */
  latestProfiledRun?: ParseRunRef | null;
}

/**
 * Derives the CV analysis state shown to both candidate and recruiter from the
 * latest parse run of a resume version. `stale` marks an in-flight run that the
 * recovery policy would fail, so it can be requested again.
 * `newerAnalysisAvailable` is only set when the application is pinned and a
 * different, newer succeeded run with a profile exists for the same CV.
 */
export function deriveResumeAnalysisState(
  run: LatestResumeParseRunSummary | null,
  options: ResumeAnalysisStateOptions = {},
): ResumeAnalysisState {
  const { pinnedRun, latestProfiledRun } = options;
  const newerAnalysisAvailable =
    !!pinnedRun &&
    !!latestProfiledRun &&
    latestProfiledRun.id !== pinnedRun.id &&
    isNewerParseRun(latestProfiledRun, pinnedRun);
  if (!run)
    return {
      status: 'NOT_STARTED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable,
      progress: null,
    };

  const profileAvailable = run.profiles.length > 0;
  switch (run.status) {
    case 'PENDING':
    case 'PROCESSING':
      return {
        status: run.status,
        canRetry: options.stale === true,
        profileAvailable: false,
        progress:
          run.status === 'PROCESSING'
            ? readProgress(
                run.progressStage,
                run.progressPercent,
                run.progressParts,
                run.progressCounts,
              )
            : null,
        newerAnalysisAvailable,
      };
    case 'SUCCEEDED':
      // Parsing succeeded but no CV profile was stored (older parser or a failed
      // profile save): the analysis may be requested again.
      return {
        status: 'SUCCEEDED',
        canRetry: !profileAvailable,
        profileAvailable,
        newerAnalysisAvailable,
        progress: null,
      };
    default:
      return {
        status: 'FAILED',
        canRetry: true,
        profileAvailable: false,
        newerAnalysisAvailable,
        progress: null,
      };
  }
}
