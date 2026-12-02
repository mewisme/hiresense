import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import { ResumeParseRunsRepository } from './resume-parse-runs.repository';

const TOKEN = '94dfd7ae-c742-4475-9211-1bb2a2fc7707';
const CUTOFF = new Date('2026-11-27T00:00:00.000Z');

function createRepository() {
  const updateMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
  const updateManyAndReturn = jest.fn(async (_args: unknown) => [
    { id: 3n, publicId: 'ParseRun0001' },
  ]);
  const findUnique = jest.fn(async (_args: unknown) => ({
    publicId: 'ParseRun0001',
  }));
  const client = {
    resumeParseRun: { updateMany, updateManyAndReturn, findUnique },
  };
  const prisma = {
    ...client,
    $transaction: async (callback: (tx: typeof client) => Promise<unknown>) =>
      callback(client),
  } as unknown as PrismaService;
  const recordEvent = jest.fn(async (..._args: unknown[]) => ({}));
  const repository = new ResumeParseRunsRepository(prisma, {
    recordEvent,
  } as never);
  return { repository, updateMany, updateManyAndReturn, recordEvent };
}

describe('ResumeParseRunsRepository claim fencing', () => {
  it('claims only a PENDING run and returns the fencing token', async () => {
    const f = createRepository();
    const claimed = await f.repository.claim('ParseRun0001');
    expect(f.updateManyAndReturn).toHaveBeenCalledWith({
      where: { publicId: 'ParseRun0001', status: 'PENDING' },
      data: expect.objectContaining({
        status: 'PROCESSING',
        claimToken: expect.any(String),
        heartbeatAt: expect.any(Date),
        startedAt: expect.any(Date),
      }),
      select: { id: true, publicId: true },
    });
    expect(claimed).toMatchObject({
      id: 3n,
      publicId: 'ParseRun0001',
      claimToken: expect.any(String),
      startedAt: expect.any(Date),
    });
    f.updateManyAndReturn.mockResolvedValueOnce([]);
    await expect(f.repository.claim('ParseRun0001')).resolves.toBeNull();
  });

  it('fences heartbeat, progress, success and retry to the owner token and PROCESSING', async () => {
    const f = createRepository();
    await f.repository.heartbeat(3n, TOKEN);
    expect(f.updateMany).toHaveBeenLastCalledWith({
      where: { id: 3n, status: 'PROCESSING', claimToken: TOKEN },
      data: { heartbeatAt: expect.any(Date) },
    });
    await f.repository.markProgress(3n, TOKEN, 'ANALYZING', 20);
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 3n,
          status: 'PROCESSING',
          claimToken: TOKEN,
        }),
      }),
    );
    await f.repository.markSucceeded(3n, TOKEN, { rawText: 'x' });
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 3n, status: 'PROCESSING', claimToken: TOKEN },
        data: expect.objectContaining({
          status: 'SUCCEEDED',
          claimToken: null,
          heartbeatAt: null,
        }),
      }),
    );
    await f.repository.markRetryPending(3n, TOKEN, {
      errorCode: 'AI_TIMEOUT',
      errorMessage: 'timeout',
    });
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 3n, status: 'PROCESSING', claimToken: TOKEN },
        data: expect.objectContaining({
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          startedAt: null,
        }),
      }),
    );
  });

  it('fails an owned run with the token, an unclaimed run only while PENDING', async () => {
    const f = createRepository();
    const input = { errorCode: 'X', errorMessage: 'y' };
    await f.repository.markFailed(3n, TOKEN, input);
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 3n, status: 'PROCESSING', claimToken: TOKEN },
      }),
    );
    await f.repository.markFailedUnclaimed(3n, input);
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: 3n, status: 'PENDING' } }),
    );
  });

  it('re-checks staleness inside the supersede and bulk reset UPDATEs', async () => {
    const f = createRepository();
    await f.repository.markStaleFailed(3n, CUTOFF, {
      errorCode: 'AI_RUN_STALE',
      errorMessage: 'stale',
    });
    const stale: Prisma.ResumeParseRunWhereInput['OR'] = [
      { heartbeatAt: { lte: CUTOFF } },
      { heartbeatAt: null, startedAt: { lte: CUTOFF } },
      { heartbeatAt: null, startedAt: null, createdAt: { lte: CUTOFF } },
    ];
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          id: 3n,
          status: { in: ['PENDING', 'PROCESSING'] },
          OR: stale,
        },
      }),
    );
    await expect(
      f.repository.resetStaleProcessingToPending(CUTOFF),
    ).resolves.toEqual(['ParseRun0001']);
    expect(f.updateManyAndReturn).toHaveBeenLastCalledWith({
      where: { status: 'PROCESSING', OR: stale },
      data: expect.objectContaining({
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
      }),
      select: { publicId: true },
    });
  });

  it('row-locks the run for the owner only', async () => {
    const f = createRepository();
    const queryRaw = jest.fn(async (..._args: unknown[]) => [{ id: 3n }]);
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
    await expect(f.repository.lockClaim(3n, TOKEN, tx)).resolves.toBe(true);
    queryRaw.mockResolvedValueOnce([]);
    await expect(f.repository.lockClaim(3n, TOKEN, tx)).resolves.toBe(false);
  });
});
