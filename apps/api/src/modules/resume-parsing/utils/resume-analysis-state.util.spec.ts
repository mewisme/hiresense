import { describe, expect, it } from '@jest/globals';
import {
  deriveResumeAnalysisState,
  type LatestResumeParseRunSummary,
} from './resume-analysis-state.util';

function run(
  status: string,
  profiles: Array<{ id: bigint }> = [],
): LatestResumeParseRunSummary {
  return {
    id: 1n,
    resumeVersionId: 2n,
    status,
    createdAt: new Date('2026-11-16T00:00:00.000Z'),
    startedAt: null,
    profiles,
  };
}

describe('deriveResumeAnalysisState', () => {
  it('lets a recruiter start the analysis when none exists', () => {
    expect(deriveResumeAnalysisState(null)).toEqual({
      status: 'NOT_STARTED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable: false,
      progress: null,
    });
  });

  it('locks retry while a run is in flight unless it is stale', () => {
    expect(deriveResumeAnalysisState(run('PENDING'))).toMatchObject({
      status: 'PENDING',
      canRetry: false,
    });
    expect(deriveResumeAnalysisState(run('PROCESSING'))).toMatchObject({
      status: 'PROCESSING',
      canRetry: false,
    });
    expect(
      deriveResumeAnalysisState(run('PROCESSING'), { stale: true }),
    ).toMatchObject({ status: 'PROCESSING', canRetry: true });
  });

  it('reports recorded progress only while processing', () => {
    const processing = {
      ...run('PROCESSING'),
      progressStage: 'ANALYZING',
      progressPercent: 42,
      progressParts: ['EXPERIENCE', 'BOGUS', 'STRUCTURE', 'EXPERIENCE'],
      progressCounts: { EXPERIENCE: 2, STRUCTURE: -1, SKILLS: 9, EXTRA: 'x' },
    };
    // Arrival order is kept (streaming order); unknown or repeated parts and
    // counts that are invalid or belong to unfinished parts are dropped.
    expect(deriveResumeAnalysisState(processing).progress).toEqual({
      stage: 'ANALYZING',
      percent: 42,
      completedParts: ['EXPERIENCE', 'STRUCTURE'],
      partCounts: { EXPERIENCE: 2 },
    });
    expect(
      deriveResumeAnalysisState({ ...processing, status: 'PENDING' }).progress,
    ).toBeNull();
    expect(
      deriveResumeAnalysisState({ ...processing, progressStage: 'BOGUS' })
        .progress,
    ).toBeNull();
    expect(deriveResumeAnalysisState(run('PROCESSING')).progress).toBeNull();
  });

  it('allows retry after a failure', () => {
    expect(deriveResumeAnalysisState(run('FAILED'))).toEqual({
      status: 'FAILED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable: false,
      progress: null,
    });
  });

  it('only allows retrying a success that produced no profile', () => {
    expect(deriveResumeAnalysisState(run('SUCCEEDED', [{ id: 5n }]))).toEqual({
      status: 'SUCCEEDED',
      canRetry: false,
      profileAvailable: true,
      newerAnalysisAvailable: false,
      progress: null,
    });
    expect(deriveResumeAnalysisState(run('SUCCEEDED'))).toEqual({
      status: 'SUCCEEDED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable: false,
      progress: null,
    });
  });

  describe('newerAnalysisAvailable', () => {
    const older = { id: 3n, createdAt: new Date('2026-11-10T00:00:00.000Z') };
    const newer = { id: 8n, createdAt: new Date('2026-11-15T00:00:00.000Z') };
    const latest = run('SUCCEEDED', [{ id: 5n }]);

    it('is set when a different newer profiled run exists than the pinned one', () => {
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: older,
          latestProfiledRun: newer,
        }).newerAnalysisAvailable,
      ).toBe(true);
    });

    it('is not set when the pin is already the latest profiled run', () => {
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: newer,
          latestProfiledRun: newer,
        }).newerAnalysisAvailable,
      ).toBe(false);
    });

    it('is not set when the pin is newer than the latest profiled run', () => {
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: newer,
          latestProfiledRun: older,
        }).newerAnalysisAvailable,
      ).toBe(false);
    });

    it('is not set without a pin or without a profiled run', () => {
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: null,
          latestProfiledRun: newer,
        }).newerAnalysisAvailable,
      ).toBe(false);
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: older,
          latestProfiledRun: null,
        }).newerAnalysisAvailable,
      ).toBe(false);
    });

    it('breaks equal creation times by run id', () => {
      const sameInstant = { id: 4n, createdAt: older.createdAt };
      expect(
        deriveResumeAnalysisState(latest, {
          pinnedRun: older,
          latestProfiledRun: sameInstant,
        }).newerAnalysisAvailable,
      ).toBe(true);
    });
  });
});
