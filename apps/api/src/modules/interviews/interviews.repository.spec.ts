import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { InterviewsRepository } from './interviews.repository';

function createTx(rows: Array<{ id: bigint; scheduleRevision: number }>) {
  const queryRaw = jest.fn(async (_query: Prisma.Sql) => rows);
  const interviewUpdate = jest.fn(async (..._args: unknown[]) => ({}));
  const eventCreate = jest.fn(
    async (args: { data: { interviewId: bigint } }) => ({
      publicId: `event-${args.data.interviewId}`,
    }),
  );
  const tx = {
    $queryRaw: queryRaw,
    interview: { update: interviewUpdate },
    interviewEvent: { create: eventCreate },
  } as unknown as Prisma.TransactionClient;
  return { tx, queryRaw, interviewUpdate, eventCreate };
}

describe('InterviewsRepository application closure', () => {
  const repository = new InterviewsRepository({} as unknown as PrismaService);

  it('cancels only future scheduled interviews, in id order, with a CANCELLED event each', async () => {
    const { tx, queryRaw, interviewUpdate, eventCreate } = createTx([
      { id: 7n, scheduleRevision: 2 },
      { id: 9n, scheduleRevision: 1 },
    ]);
    const at = new Date('2026-11-27T10:00:00.000Z');

    await expect(
      repository.cancelFutureScheduledForApplication(5n, 3n, at, tx),
    ).resolves.toEqual([
      { interviewId: 7n, scheduleRevision: 2, eventPublicId: 'event-7' },
      { interviewId: 9n, scheduleRevision: 1, eventPublicId: 'event-9' },
    ]);

    const sql = queryRaw.mock.calls[0]![0].sql;
    expect(sql).toContain("status = 'SCHEDULED'");
    expect(sql).toContain('starts_at >');
    expect(sql).toContain('ORDER BY id');
    expect(sql).toContain('FOR UPDATE');
    expect(interviewUpdate).toHaveBeenCalledTimes(2);
    expect(interviewUpdate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 7n },
        data: expect.objectContaining({
          status: 'CANCELLED',
          cancelledAt: at,
          candidateConfirmedRevision: null,
          candidateConfirmedAt: null,
        }),
      }),
    );
    expect(eventCreate).toHaveBeenNthCalledWith(1, {
      data: {
        interviewId: 7n,
        actorUserId: 3n,
        eventType: 'CANCELLED',
        scheduleRevision: 2,
        note: null,
      },
    });
  });

  it('does nothing when no future scheduled interview exists', async () => {
    const { tx, interviewUpdate, eventCreate } = createTx([]);
    await expect(
      repository.cancelFutureScheduledForApplication(5n, 3n, new Date(), tx),
    ).resolves.toEqual([]);
    expect(interviewUpdate).not.toHaveBeenCalled();
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it('ignores closed applications for overlap and hides their dangling interviews from calendars', async () => {
    const findFirst = jest.fn(async (..._args: unknown[]) => null);
    const findMany = jest.fn(async (..._args: unknown[]) => []);
    const db = {
      interview: { findFirst, findMany },
    } as unknown as PrismaService;
    const repo = new InterviewsRepository(db);

    await repo.findOverlap(
      1n,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-01T01:00:00Z'),
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          application: {
            withdrawnAt: null,
            currentStage: { isTerminal: false },
          },
        }),
      }),
    );

    await repo.listForCompanyRange(
      1n,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-08T00:00:00Z'),
    );
    await repo.listForCandidateRange(
      1n,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-08T00:00:00Z'),
    );
    for (const call of findMany.mock.calls) {
      expect(call[0]).toMatchObject({
        where: {
          NOT: {
            status: 'SCHEDULED',
            startsAt: { gt: expect.any(Date) },
            application: {
              OR: [
                { withdrawnAt: { not: null } },
                { currentStage: { isTerminal: true } },
              ],
            },
          },
        },
      });
    }
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
