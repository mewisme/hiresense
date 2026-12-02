import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { AiInferenceService } from '../../infrastructure/ai/ai-inference.service';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { MetricsService } from '../../infrastructure/metrics/metrics.service';
import type { NotificationPublisher } from '../notifications/notification.publisher';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { AiRunRealtimeNotifier } from './ai-run-realtime.notifier';
import type { ResumeParsingService } from '../resume-parsing/resume-parsing.service';
import type { AiRunRecoveryRepository } from './ai-run-recovery.repository';
import { AiRunRecoveryService } from './ai-run-recovery.service';

const BASE = {
  enabled: true,
  maxAttempts: 3,
  baseDelayMs: 60_000,
  maxDelayMs: 7_200_000,
  batchSize: 10,
  failedWindowHours: 24,
  missingWindowHours: 72,
};

function build(options: {
  recovery?: Partial<typeof BASE>;
  aiReady?: boolean;
  repo?: Record<string, unknown>;
  resumeParsing?: Record<string, unknown>;
  rollback?: boolean;
}) {
  const tx = {};
  const repo = {
    findStaleProcessing: jest.fn(async (type: string) =>
      type === 'RESUME_PARSE' ? [1n] : [],
    ),
    getAttempts: jest.fn(async () => 0),
    lockStale: jest.fn(async () => true),
    recordAttempt: jest.fn(async () => 1),
    markStaleExhausted: jest.fn(async () => 'pub000000001'),
    markGaveUp: jest.fn(async () => undefined),
    resetStaleToPending: jest.fn(async () => 'pub000000001'),
    findDueFailed: jest.fn(async () => []),
    requeueFailed: jest.fn(async () => true),
    findUnparsedResumeVersions: jest.fn(async () => []),
    countGaveUp: jest.fn(async () => ({})),
    pruneIdle: jest.fn(async () => 0),
    ...options.repo,
  };
  const metrics = {
    observeRunRecovery: jest.fn(),
    setGaveUpRuns: jest.fn(),
  };
  const notifications = { recordEvent: jest.fn(async () => null) };
  const aiClient = {
    checkReady: jest.fn(async () => {
      if (options.aiReady === false) throw new Error('down');
    }),
  };
  const resumeParsing = {
    requestAnalysisForResumeVersion: jest.fn(async () => ({})),
    ...options.resumeParsing,
  };
  const realtimeRuns = { runChanged: jest.fn(async () => undefined) };
  const realtime = { adminChanged: jest.fn(async () => undefined) };
  const service = new AiRunRecoveryService(
    {
      getOrThrow: () => ({ ...BASE, ...options.recovery }),
    } as unknown as ConfigService,
    {
      $transaction: async (cb: (t: unknown) => unknown) => {
        const value = await cb(tx);
        if (options.rollback) throw new Error('rollback');
        return value;
      },
    } as unknown as PrismaService,
    repo as unknown as AiRunRecoveryRepository,
    aiClient as unknown as AiInferenceService,
    resumeParsing as unknown as ResumeParsingService,
    notifications as unknown as NotificationPublisher,
    metrics as unknown as MetricsService,
    realtimeRuns as unknown as AiRunRealtimeNotifier,
    realtime as unknown as DomainRealtimePublisher,
  );
  return {
    service,
    repo,
    metrics,
    notifications,
    aiClient,
    resumeParsing,
    tx,
    realtimeRuns,
    realtime,
  };
}

describe('AiRunRecoveryService', () => {
  it('fails a stale run past the cap, records give-up and notifies', async () => {
    const { service, repo, notifications } = build({
      repo: { getAttempts: jest.fn(async () => 3) },
    });
    const result = await service.recoverStale(new Date());
    expect(result).toEqual({ exhausted: 1, reset: 0 });
    expect(repo.markStaleExhausted).toHaveBeenCalledWith(
      'RESUME_PARSE',
      1n,
      expect.stringContaining('3'),
      expect.any(Date),
      expect.anything(),
    );
    expect(repo.markGaveUp).toHaveBeenCalledWith(
      'RESUME_PARSE',
      1n,
      'STALE_EXHAUSTED',
      expect.anything(),
    );
    expect(notifications.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'processing-failed/RESUME_PARSE/pub000000001',
        type: 'PROCESSING_FAILED',
      }),
      expect.anything(),
    );
  });

  it('gives up stale CV/JD assessment runs without a processing-failed notification', async () => {
    const { service, repo, notifications, realtimeRuns } = build({
      repo: {
        findStaleProcessing: jest.fn(async (type: string) =>
          type === 'CV_JOB_ASSESSMENT' ? [7n] : [],
        ),
        getAttempts: jest.fn(async () => 3),
        markStaleExhausted: jest.fn(async () => 'assess000007'),
      },
    });
    expect(await service.recoverStale(new Date())).toEqual({
      exhausted: 1,
      reset: 0,
    });
    expect(repo.markStaleExhausted).toHaveBeenCalledWith(
      'CV_JOB_ASSESSMENT',
      7n,
      expect.any(String),
      expect.any(Date),
      expect.anything(),
    );
    expect(repo.markGaveUp).toHaveBeenCalledWith(
      'CV_JOB_ASSESSMENT',
      7n,
      'STALE_EXHAUSTED',
      expect.anything(),
    );
    expect(notifications.recordEvent).not.toHaveBeenCalled();
    expect(realtimeRuns.runChanged).toHaveBeenCalledWith(
      'CV_JOB_ASSESSMENT',
      'assess000007',
    );
  });

  it('spends an attempt and resets the stale run to PENDING in the same transaction', async () => {
    const { service, repo, notifications, realtimeRuns, realtime, tx } = build({
      repo: { resetStaleToPending: jest.fn(async () => 'pub000000001') },
    });
    const cutoff = new Date();
    const result = await service.recoverStale(cutoff);
    expect(result).toEqual({ exhausted: 0, reset: 1 });
    expect(repo.recordAttempt).toHaveBeenCalledWith(
      'RESUME_PARSE',
      1n,
      { errorCode: 'AI_RUN_STALE', attemptsAfter: 1, nextAttemptAt: null },
      tx,
    );
    expect(repo.resetStaleToPending).toHaveBeenCalledWith(
      'RESUME_PARSE',
      1n,
      cutoff,
      tx,
    );
    expect(repo.markStaleExhausted).not.toHaveBeenCalled();
    expect(notifications.recordEvent).not.toHaveBeenCalled();
    expect(realtimeRuns.runChanged).toHaveBeenCalledWith(
      'RESUME_PARSE',
      'pub000000001',
    );
    expect(realtime.adminChanged).not.toHaveBeenCalled();
  });

  it('rolls the spent attempt back when the PENDING reset fails', async () => {
    const { service } = build({
      repo: {
        resetStaleToPending: jest.fn(async () => {
          throw new Error('reset failed');
        }),
      },
    });
    await expect(service.recoverStale(new Date())).rejects.toThrow(
      'reset failed',
    );
  });

  it('keeps scanning full batches until no stale run is left', async () => {
    const findStaleProcessing = jest
      .fn<(type: string) => Promise<bigint[]>>()
      .mockImplementation(async (type) => {
        if (type !== 'RESUME_PARSE') return [];
        return findStaleProcessing.mock.calls.filter(
          ([t]) => t === 'RESUME_PARSE',
        ).length === 1
          ? [1n, 2n]
          : [3n];
      });
    const { service, repo } = build({
      recovery: { batchSize: 2 },
      repo: {
        findStaleProcessing,
        resetStaleToPending: jest.fn(async () => 'pub'),
      },
    });
    expect(await service.recoverStale(new Date())).toEqual({
      exhausted: 0,
      reset: 3,
    });
    expect(repo.recordAttempt).toHaveBeenCalledTimes(3);
  });

  it('skips a run that heartbeated after the scan without attempts or notifications', async () => {
    const { service, repo, notifications, realtimeRuns, metrics } = build({
      repo: {
        lockStale: jest.fn(async () => false),
        getAttempts: jest.fn(async () => 3),
      },
    });
    const cutoff = new Date('2026-02-02T00:00:00.000Z');
    expect(await service.recoverStale(cutoff)).toEqual({
      exhausted: 0,
      reset: 0,
    });
    expect(repo.lockStale).toHaveBeenCalledWith(
      'RESUME_PARSE',
      1n,
      cutoff,
      expect.anything(),
    );
    expect(repo.recordAttempt).not.toHaveBeenCalled();
    expect(repo.markStaleExhausted).not.toHaveBeenCalled();
    expect(repo.markGaveUp).not.toHaveBeenCalled();
    expect(notifications.recordEvent).not.toHaveBeenCalled();
    expect(realtimeRuns.runChanged).not.toHaveBeenCalled();
    expect(metrics.observeRunRecovery).toHaveBeenCalledWith(
      'RESUME_PARSE',
      'stale_reset',
      0,
    );
  });

  it('does not record give-up when the exhausting UPDATE no longer matches', async () => {
    const { service, repo, notifications } = build({
      repo: {
        getAttempts: jest.fn(async () => 3),
        markStaleExhausted: jest.fn(async () => null),
      },
    });
    expect(await service.recoverStale(new Date())).toEqual({
      exhausted: 0,
      reset: 0,
    });
    expect(repo.markGaveUp).not.toHaveBeenCalled();
    expect(notifications.recordEvent).not.toHaveBeenCalled();
  });

  it('re-queues due failed runs with exponential backoff and gives up exhausted ones', async () => {
    const dueRows = async (...args: unknown[]) =>
      args[0] === 'RESUME_PARSE'
        ? [
            {
              id: 5n,
              publicId: 'p5',
              errorCode: 'AI_TIMEOUT',
              attempts: 0,
              exhausted: false,
            },
            {
              id: 6n,
              publicId: 'p6',
              errorCode: 'AI_TIMEOUT',
              attempts: 3,
              exhausted: true,
            },
          ]
        : [];
    const { service, repo, metrics } = build({
      repo: { findDueFailed: jest.fn(dueRows) },
    });
    const before = Date.now();
    const result = await service.requeueDueFailed();
    expect(result).toEqual({ requeued: 1, gaveUp: 1 });
    const call = (repo.recordAttempt as jest.Mock).mock.calls[0]!;
    expect(call.slice(0, 2)).toEqual(['RESUME_PARSE', 5n]);
    const input = call[2] as { attemptsAfter: number; nextAttemptAt: Date };
    expect(input.attemptsAfter).toBe(1);
    const delay = input.nextAttemptAt.getTime() - before;
    expect(delay).toBeGreaterThanOrEqual(300_000);
    expect(delay).toBeLessThan(310_000);
    expect(repo.requeueFailed).toHaveBeenCalledTimes(1);
    expect(repo.requeueFailed).toHaveBeenCalledWith(
      'RESUME_PARSE',
      5n,
      expect.anything(),
    );
    expect(repo.markGaveUp).toHaveBeenCalledWith(
      'RESUME_PARSE',
      6n,
      'MAX_ATTEMPTS',
      expect.anything(),
    );
    expect(metrics.observeRunRecovery).toHaveBeenCalledWith(
      'RESUME_PARSE',
      'failed_requeued',
      1,
    );
  });

  it('mutates nothing while the AI service is unavailable', async () => {
    const { service, repo, metrics } = build({
      aiReady: false,
      repo: {
        findDueFailed: jest.fn(async () => [
          {
            id: 5n,
            publicId: 'p5',
            errorCode: 'AI_TIMEOUT',
            attempts: 0,
            exhausted: false,
          },
        ]),
      },
    });
    const result = await service.requeueDueFailed();
    expect(result).toEqual({ requeued: 0, gaveUp: 0 });
    expect(repo.recordAttempt).not.toHaveBeenCalled();
    expect(repo.requeueFailed).not.toHaveBeenCalled();
    expect(metrics.observeRunRecovery).toHaveBeenCalledWith(
      'RESUME_PARSE',
      'skipped_ai_unavailable',
    );
  });

  it('does nothing when disabled', async () => {
    const { service, repo } = build({ recovery: { enabled: false } });
    expect(await service.recoverStale(new Date())).toEqual({
      exhausted: 0,
      reset: 0,
    });
    expect(await service.requeueDueFailed()).toEqual({
      requeued: 0,
      gaveUp: 0,
    });
    expect(await service.enqueueUnparsedResumes()).toBe(0);
    await service.refreshGaugesAndPrune();
    for (const fn of Object.values(repo)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('requests analysis for unparsed resume versions and gives up after the cap', async () => {
    const { service, repo, resumeParsing } = build({
      repo: {
        findUnparsedResumeVersions: jest.fn(async () => [
          { id: 10n, attempts: 0 },
          { id: 11n, attempts: 2 },
        ]),
      },
      resumeParsing: {
        requestAnalysisForResumeVersion: jest.fn(async (id: bigint) => {
          if (id === 11n) throw new Error('queue down');
          return {};
        }),
      },
    });
    expect(await service.enqueueUnparsedResumes()).toBe(1);
    expect(resumeParsing.requestAnalysisForResumeVersion).toHaveBeenCalledTimes(
      2,
    );
    expect(repo.recordAttempt).toHaveBeenCalledWith(
      'RESUME_VERSION_UNPARSED',
      10n,
      { errorCode: null, attemptsAfter: 1, nextAttemptAt: null },
    );
    expect(repo.markGaveUp).toHaveBeenCalledWith(
      'RESUME_VERSION_UNPARSED',
      11n,
      'MAX_ATTEMPTS',
    );
    expect(repo.markGaveUp).toHaveBeenCalledTimes(1);
  });

  it('publishes the exhausted run only after the stale transaction commits', async () => {
    const { service, realtimeRuns, realtime } = build({
      repo: { getAttempts: jest.fn(async () => 3) },
    });
    await service.recoverStale(new Date());
    expect(realtimeRuns.runChanged).toHaveBeenCalledTimes(1);
    expect(realtimeRuns.runChanged).toHaveBeenCalledWith(
      'RESUME_PARSE',
      'pub000000001',
    );
    expect(realtime.adminChanged).toHaveBeenCalledWith(
      'notification-operations',
    );
  });

  it('publishes nothing when the stale transaction rolls back', async () => {
    const { service, realtimeRuns, realtime } = build({
      rollback: true,
      repo: { getAttempts: jest.fn(async () => 3) },
    });
    await expect(service.recoverStale(new Date())).rejects.toThrow('rollback');
    expect(realtimeRuns.runChanged).not.toHaveBeenCalled();
    expect(realtime.adminChanged).not.toHaveBeenCalled();
  });

  it('publishes only runs that were actually re-queued and give-ups as admin hints', async () => {
    const dueRows = async (...args: unknown[]) =>
      args[0] === 'RESUME_PARSE'
        ? [
            {
              id: 5n,
              publicId: 'p5',
              errorCode: 'AI_TIMEOUT',
              attempts: 0,
              exhausted: false,
            },
            {
              id: 7n,
              publicId: 'p7',
              errorCode: 'AI_TIMEOUT',
              attempts: 0,
              exhausted: false,
            },
            {
              id: 6n,
              publicId: 'p6',
              errorCode: 'AI_TIMEOUT',
              attempts: 3,
              exhausted: true,
            },
          ]
        : [];
    const { service, realtimeRuns, realtime } = build({
      repo: {
        findDueFailed: jest.fn(dueRows),
        requeueFailed: jest.fn(async (...args: unknown[]) => args[1] === 5n),
      },
    });
    await service.requeueDueFailed();
    expect(realtimeRuns.runChanged).toHaveBeenCalledTimes(1);
    expect(realtimeRuns.runChanged).toHaveBeenCalledWith('RESUME_PARSE', 'p5');
    expect(realtime.adminChanged).toHaveBeenCalledWith('ai-runs');
  });
});
