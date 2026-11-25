import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { SIGNAL_SWEEP_BATCH } from './job-personalization.policy';
import { JobSearchSignalSweeperService } from './job-search-signal-sweeper.service';

describe('JobSearchSignalSweeperService', () => {
  it('deletes expired signals in batches until a short batch', async () => {
    const executeRaw = jest
      .fn<(...args: unknown[]) => Promise<number>>()
      .mockResolvedValueOnce(SIGNAL_SWEEP_BATCH)
      .mockResolvedValueOnce(SIGNAL_SWEEP_BATCH)
      .mockResolvedValueOnce(7);
    const sweeper = new JobSearchSignalSweeperService({
      $executeRaw: executeRaw,
    } as unknown as PrismaService);
    const now = new Date('2026-01-01T00:00:00Z');

    await expect(sweeper.sweep(now)).resolves.toBe(2 * SIGNAL_SWEEP_BATCH + 7);
    expect(executeRaw).toHaveBeenCalledTimes(3);
    expect(executeRaw.mock.calls[0]).toContain(now);
  });
});
