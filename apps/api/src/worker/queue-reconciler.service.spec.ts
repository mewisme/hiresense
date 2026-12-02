import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { AsyncJobQueueService } from '../infrastructure/queue/async-job-queue.service';
import type { JobIntelligenceRunsRepository } from '../modules/jobs/repositories/job-intelligence-runs.repository';
import type { ResumeParseRunsRepository } from '../modules/resume-parsing/repositories/resume-parse-runs.repository';
import type { ApplicationMatchRunsRepository } from '../modules/matching/repositories/application-match-runs.repository';
import type { CandidateJobRecommendationRunsRepository } from '../modules/recommendations/candidate-job-recommendation-runs.repository';
import type { ApplicationMatchingService } from '../modules/matching/application-matching.service';
import type { AiRunRecoveryService } from '../modules/ai-run-recovery/ai-run-recovery.service';
import type { AiRunRealtimeNotifier } from '../modules/ai-run-recovery/ai-run-realtime.notifier';
import type { CvJobAssessmentRunsRepository } from '../modules/matching/assessments/cv-job-assessment-runs.repository';
import { QueueReconcilerService } from './queue-reconciler.service';

const noAssessmentRuns = {
  resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
  findPendingIds: jest.fn(async () => [] as string[]),
} as unknown as CvJobAssessmentRunsRepository;

function createRunRealtime() {
  return { runChanged: jest.fn(async () => undefined) };
}

function createRecovery(overrides: Record<string, unknown> = {}) {
  return {
    recoverStale: jest.fn(async () => ({ exhausted: 0, reset: 0 })),
    requeueDueFailed: jest.fn(async () => ({ requeued: 0, gaveUp: 0 })),
    enqueueUnparsedResumes: jest.fn(async () => 0),
    refreshGaugesAndPrune: jest.fn(async () => undefined),
    ...overrides,
  } as unknown as AiRunRecoveryService;
}

function createRecommendationRecovery() {
  const now = Date.now();
  const runs = [
    {
      publicId: 'recPending01',
      status: 'PENDING',
      heartbeatAt: null as Date | null,
      claimToken: null as string | null,
    },
    {
      publicId: 'recStale0001',
      status: 'PROCESSING',
      heartbeatAt: new Date(now - 600_000),
      claimToken: 'abandoned-claim',
    },
    {
      publicId: 'recHealthy01',
      status: 'PROCESSING',
      heartbeatAt: new Date(now + 60_000),
      claimToken: 'healthy-claim',
    },
  ];
  const resetStaleProcessingToPending = jest.fn(async (cutoff: Date) => {
    const recovered: string[] = [];
    for (const run of runs) {
      if (
        run.status === 'PROCESSING' &&
        run.heartbeatAt &&
        run.heartbeatAt <= cutoff
      ) {
        run.status = 'PENDING';
        run.claimToken = null;
        run.heartbeatAt = null;
        recovered.push(run.publicId);
      }
    }
    return recovered;
  });
  const recommendationRuns = {
    resetStaleProcessingToPending,
    findPendingIds: jest.fn(async () =>
      runs.filter((run) => run.status === 'PENDING').map((run) => run.publicId),
    ),
  } as unknown as CandidateJobRecommendationRunsRepository;
  const delivered = new Set<string>();
  const connection = { available: true };
  const enqueueCandidateJobRecommendations = jest.fn(async (id: string) => {
    if (!connection.available) throw new Error('Queue unavailable');
    delivered.add(id);
  });
  const emptyRuns = {
    resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
    findPendingIds: jest.fn(async () => []),
    findPendingPublicIds: jest.fn(async () => []),
  };
  const runRealtime = createRunRealtime();
  const createService = () =>
    new QueueReconcilerService(
      {
        getOrThrow: jest.fn((key: string) =>
          key === 'ai.staleRunAfterMs' ? 300_000 : 30_000,
        ),
      } as unknown as ConfigService,
      {
        enqueueCandidateJobRecommendations,
      } as unknown as AsyncJobQueueService,
      emptyRuns as unknown as ResumeParseRunsRepository,
      emptyRuns as unknown as JobIntelligenceRunsRepository,
      emptyRuns as unknown as ApplicationMatchRunsRepository,
      recommendationRuns,
      {
        enqueueMissingHybridRuns: jest.fn(async () => 0),
        repairCurrentMatchRuns: jest.fn(async () => 0),
      } as unknown as ApplicationMatchingService,
      createRecovery(),
      runRealtime as unknown as AiRunRealtimeNotifier,
      noAssessmentRuns,
    );
  return {
    runs,
    delivered,
    connection,
    createService,
    resetStaleProcessingToPending,
    runRealtime,
  };
}

describe('QueueReconcilerService', () => {
  it('recovers stale processing runs and reconstructs pending delivery from PostgreSQL', async () => {
    const enqueueResumeParse = jest.fn(async () => undefined);
    const enqueueJobIntelligence = jest.fn(async () => undefined);
    const enqueueApplicationMatching = jest.fn(async () => undefined);
    const enqueueCandidateJobRecommendations = jest.fn(async () => undefined);
    const resumeRuns = {
      resetStaleProcessingToPending: jest.fn(async () => ['resumeStale1']),
      findPendingIds: jest.fn(async () => ['resume-1', 'resume-2']),
    } as unknown as ResumeParseRunsRepository;
    const jobRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [
        'jobStale1',
        'jobStale2',
      ]),
      findPendingIds: jest.fn(async () => ['job-1']),
    } as unknown as JobIntelligenceRunsRepository;
    const matchRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [
        'matchStale1',
        'matchStale2',
        'matchStale3',
      ]),
      findPendingPublicIds: jest.fn(async () => ['match-1']),
    } as unknown as ApplicationMatchRunsRepository;
    const recommendationRuns = {
      resetStaleProcessingToPending: jest.fn(async () => ['recStale0001']),
      findPendingIds: jest.fn(async () => ['recPublic001']),
    } as unknown as CandidateJobRecommendationRunsRepository;
    const config = {
      getOrThrow: jest.fn((key: string) =>
        key === 'ai.staleRunAfterMs' ? 300000 : 30000,
      ),
    } as unknown as ConfigService;
    const runRealtime = createRunRealtime();
    const service = new QueueReconcilerService(
      config,
      {
        enqueueResumeParse,
        enqueueJobIntelligence,
        enqueueApplicationMatching,
        enqueueCandidateJobRecommendations,
      } as unknown as AsyncJobQueueService,
      resumeRuns,
      jobRuns,
      matchRuns,
      recommendationRuns,
      {
        enqueueMissingHybridRuns: jest.fn(async () => 0),
        repairCurrentMatchRuns: jest.fn(async () => 0),
      } as unknown as ApplicationMatchingService,
      createRecovery(),
      runRealtime as unknown as AiRunRealtimeNotifier,
      noAssessmentRuns,
    );

    await service.reconcile();

    expect(enqueueResumeParse).toHaveBeenCalledTimes(2);
    expect(enqueueResumeParse).toHaveBeenCalledWith('resume-1');
    expect(enqueueJobIntelligence).toHaveBeenCalledWith('job-1');
    expect(enqueueApplicationMatching).toHaveBeenCalledWith('match-1');
    expect(enqueueCandidateJobRecommendations).toHaveBeenCalledWith(
      'recPublic001',
    );
    expect(resumeRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
    expect(jobRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
    expect(matchRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
    expect(
      jest.mocked(matchRuns.resetStaleProcessingToPending).mock
        .invocationCallOrder[0],
    ).toBeLessThan(enqueueApplicationMatching.mock.invocationCallOrder[0]);
    // One hint per row the bulk reset actually changed, after the reset resolved.
    expect(runRealtime.runChanged.mock.calls).toEqual([
      ['RESUME_PARSE', 'resumeStale1'],
      ['JOB_INTELLIGENCE', 'jobStale1'],
      ['JOB_INTELLIGENCE', 'jobStale2'],
      ['APPLICATION_MATCH', 'matchStale1'],
      ['APPLICATION_MATCH', 'matchStale2'],
      ['APPLICATION_MATCH', 'matchStale3'],
      ['CANDIDATE_RECOMMENDATION', 'recStale0001'],
    ]);
    expect(
      jest.mocked(resumeRuns.resetStaleProcessingToPending).mock
        .invocationCallOrder[0],
    ).toBeLessThan(runRealtime.runChanged.mock.invocationCallOrder[0]!);
  });

  it('resets stale assessment runs, hints them and replays pending pair assessments', async () => {
    const enqueueCvJobAssessment = jest.fn(async () => undefined);
    const assessmentRuns = {
      resetStaleProcessingToPending: jest.fn(async () => ['assessStale1']),
      findPendingIds: jest.fn(async () => ['assessPend01', 'assessStale1']),
    } as unknown as CvJobAssessmentRunsRepository;
    const emptyRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
      findPendingIds: jest.fn(async () => []),
      findPendingPublicIds: jest.fn(async () => []),
    };
    const runRealtime = createRunRealtime();
    const service = new QueueReconcilerService(
      {
        getOrThrow: jest.fn((key: string) =>
          key === 'ai.staleRunAfterMs' ? 300_000 : 30_000,
        ),
      } as unknown as ConfigService,
      { enqueueCvJobAssessment } as unknown as AsyncJobQueueService,
      emptyRuns as unknown as ResumeParseRunsRepository,
      emptyRuns as unknown as JobIntelligenceRunsRepository,
      emptyRuns as unknown as ApplicationMatchRunsRepository,
      emptyRuns as unknown as CandidateJobRecommendationRunsRepository,
      {
        enqueueMissingHybridRuns: jest.fn(async () => 0),
        repairCurrentMatchRuns: jest.fn(async () => 0),
      } as unknown as ApplicationMatchingService,
      createRecovery(),
      runRealtime as unknown as AiRunRealtimeNotifier,
      assessmentRuns,
    );
    await service.reconcile();
    expect(assessmentRuns.resetStaleProcessingToPending).toHaveBeenCalledWith(
      expect.any(Date),
    );
    expect(runRealtime.runChanged.mock.calls).toEqual([
      ['CV_JOB_ASSESSMENT', 'assessStale1'],
    ]);
    expect(enqueueCvJobAssessment.mock.calls).toEqual([
      ['assessPend01'],
      ['assessStale1'],
    ]);
  });

  it('reconstructs recommendation delivery after a queue outage without losing pending work', async () => {
    const fixture = createRecommendationRecovery();
    fixture.connection.available = false;
    const service = fixture.createService();

    await service.reconcile();
    expect([...fixture.delivered]).toEqual([]);
    expect(fixture.runs[0]?.status).toBe('PENDING');
    expect(fixture.runs[1]?.status).toBe('PENDING');

    fixture.connection.available = true;
    await service.reconcile();
    expect([...fixture.delivered]).toEqual(['recPending01', 'recStale0001']);

    // Queue state can be lost again; a fresh process rebuilds from durable rows.
    fixture.delivered.clear();
    await fixture.createService().reconcile();
    expect([...fixture.delivered]).toEqual(['recPending01', 'recStale0001']);
  });

  it('hints only recommendation runs the stale reset actually changed', async () => {
    const fixture = createRecommendationRecovery();
    await fixture.createService().reconcile();
    expect(fixture.runRealtime.runChanged.mock.calls).toEqual([
      ['CANDIDATE_RECOMMENDATION', 'recStale0001'],
    ]);
  });

  it('recovers only abandoned recommendation claims using the configured heartbeat cutoff', async () => {
    const fixture = createRecommendationRecovery();
    const before = Date.now();
    await fixture.createService().reconcile();
    const after = Date.now();
    const cutoff =
      fixture.resetStaleProcessingToPending.mock.calls[0]?.[0].getTime();

    expect(cutoff).toBeGreaterThanOrEqual(before - 300_000);
    expect(cutoff).toBeLessThanOrEqual(after - 300_000);
    expect(fixture.runs[1]).toMatchObject({
      status: 'PENDING',
      claimToken: null,
      heartbeatAt: null,
    });
    expect(fixture.runs[2]).toMatchObject({
      status: 'PROCESSING',
      claimToken: 'healthy-claim',
    });
    expect(fixture.delivered.has('recHealthy01')).toBe(false);
  });

  it('creates missing initial hybrid runs before replaying pending work and survives scan failure', async () => {
    const enqueueApplicationMatching = jest.fn(async () => undefined);
    const enqueueMissingHybridRuns = jest
      .fn<ApplicationMatchingService['enqueueMissingHybridRuns']>()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error('scan failed'));
    const repairCurrentMatchRuns = jest
      .fn<ApplicationMatchingService['repairCurrentMatchRuns']>()
      .mockResolvedValue(0);
    const emptyRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
      findPendingIds: jest.fn(async () => []),
      findPendingPublicIds: jest.fn(async () => ['match-1']),
    };
    const service = new QueueReconcilerService(
      {
        getOrThrow: jest.fn((key: string) =>
          key === 'ai.staleRunAfterMs' ? 300_000 : 30_000,
        ),
      } as unknown as ConfigService,
      { enqueueApplicationMatching } as unknown as AsyncJobQueueService,
      emptyRuns as unknown as ResumeParseRunsRepository,
      emptyRuns as unknown as JobIntelligenceRunsRepository,
      emptyRuns as unknown as ApplicationMatchRunsRepository,
      emptyRuns as unknown as CandidateJobRecommendationRunsRepository,
      {
        enqueueMissingHybridRuns,
        repairCurrentMatchRuns,
      } as unknown as ApplicationMatchingService,
      createRecovery(),
      createRunRealtime() as unknown as AiRunRealtimeNotifier,
      noAssessmentRuns,
    );

    await service.reconcile();
    expect(enqueueMissingHybridRuns).toHaveBeenCalledWith(200);
    expect(enqueueMissingHybridRuns.mock.invocationCallOrder[0]).toBeLessThan(
      enqueueApplicationMatching.mock.invocationCallOrder[0]!,
    );
    // Pointer repair runs first so the missing-run scan sees repaired state,
    // and a repair failure never blocks the rest of the tick.
    expect(repairCurrentMatchRuns).toHaveBeenCalledWith(200);
    expect(repairCurrentMatchRuns.mock.invocationCallOrder[0]).toBeLessThan(
      enqueueMissingHybridRuns.mock.invocationCallOrder[0]!,
    );

    repairCurrentMatchRuns.mockRejectedValueOnce(new Error('repair down'));
    await service.reconcile();
    expect(enqueueApplicationMatching).toHaveBeenCalledTimes(2);
  });

  it('keeps replaying pending work when failed-run recovery throws and caps stale runs before the bulk reset', async () => {
    const enqueueResumeParse = jest.fn(async () => undefined);
    const resumeRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
      findPendingIds: jest.fn(async () => ['resume-1']),
    };
    const emptyRuns = {
      resetStaleProcessingToPending: jest.fn(async () => [] as string[]),
      findPendingIds: jest.fn(async () => []),
      findPendingPublicIds: jest.fn(async () => []),
    };
    const recovery = createRecovery({
      requeueDueFailed: jest.fn(async () => {
        throw new Error('boom');
      }),
    });
    const service = new QueueReconcilerService(
      {
        getOrThrow: jest.fn((key: string) =>
          key === 'ai.staleRunAfterMs' ? 300_000 : 30_000,
        ),
      } as unknown as ConfigService,
      { enqueueResumeParse } as unknown as AsyncJobQueueService,
      resumeRuns as unknown as ResumeParseRunsRepository,
      emptyRuns as unknown as JobIntelligenceRunsRepository,
      emptyRuns as unknown as ApplicationMatchRunsRepository,
      emptyRuns as unknown as CandidateJobRecommendationRunsRepository,
      {
        enqueueMissingHybridRuns: jest.fn(async () => 0),
        repairCurrentMatchRuns: jest.fn(async () => 0),
      } as unknown as ApplicationMatchingService,
      recovery,
      createRunRealtime() as unknown as AiRunRealtimeNotifier,
      noAssessmentRuns,
    );

    await service.reconcile();

    expect(enqueueResumeParse).toHaveBeenCalledWith('resume-1');
    expect(
      (recovery.recoverStale as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan(
      resumeRuns.resetStaleProcessingToPending.mock.invocationCallOrder[0]!,
    );
  });
});
