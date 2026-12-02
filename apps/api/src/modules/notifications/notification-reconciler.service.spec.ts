import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { NotificationQueueService } from './notification-queue.service';
import { NotificationReconcilerService } from './notification-reconciler.service';

function createService() {
  const executeRaw = jest.fn(async (..._args: unknown[]) => 0);
  const dueEvents = [{ publicId: 'Event00000001' }];
  const dueDeliveries = [
    { publicId: 'Deliv0000001', availableAt: new Date(Date.now() - 1_000) },
  ];
  const prisma = {
    $executeRaw: executeRaw,
    notificationEvent: { findMany: jest.fn(async () => dueEvents) },
    notificationDelivery: { findMany: jest.fn(async () => dueDeliveries) },
  } as unknown as PrismaService;
  const queue = {
    enqueueEvents: jest.fn(async (_ids: readonly string[]) => undefined),
    enqueueDeliveries: jest.fn(
      async (_items: ReadonlyArray<{ publicId: string; delayMs: number }>) =>
        undefined,
    ),
  };
  const realtime = {
    adminChanged: jest.fn(async (_stream: string) => undefined),
  };
  const service = new NotificationReconcilerService(
    prisma,
    queue as unknown as NotificationQueueService,
    realtime as unknown as DomainRealtimePublisher,
    {} as ConfigService,
  );
  return { service, executeRaw, queue, prisma, realtime };
}

function sqlText(statement: unknown): string {
  if (
    statement &&
    typeof statement === 'object' &&
    'sql' in statement &&
    typeof statement.sql === 'string'
  ) {
    return statement.sql;
  }
  throw new Error('Expected a Prisma.Sql statement');
}

describe('NotificationReconcilerService stale claim recovery', () => {
  it('caps and backs off stale event claims atomically on still-stale PROCESSING rows', async () => {
    const { service, executeRaw } = createService();

    await service.reconcile();

    const sql = sqlText(executeRaw.mock.calls[0]![0]);
    expect(sql).toContain('UPDATE notification_events');
    expect(sql).toContain("WHEN attempts >= 8 THEN 'FAILED' ELSE 'PENDING'");
    expect(sql).toContain("'FANOUT_RETRIES_EXHAUSTED'");
    expect(sql).toContain(
      'LEAST(30000 * POWER(2, GREATEST(attempts - 1, 0)), 900000)',
    );
    expect(sql).toContain('claim_token = NULL');
    expect(sql).toContain('heartbeat_at = NULL');
    expect(sql).toContain("WHERE status = 'PROCESSING' AND heartbeat_at <=");
  });

  it('caps and defers stale delivery claims without touching first_attempt_at', async () => {
    const { service, executeRaw } = createService();

    await service.reconcile();

    const sql = sqlText(executeRaw.mock.calls[1]![0]);
    expect(sql).toContain('UPDATE notification_deliveries');
    expect(sql).toContain("WHEN attempts >= 8 THEN 'FAILED' ELSE 'PENDING'");
    expect(sql).toContain("'DELIVERY_RETRIES_EXHAUSTED'");
    expect(sql).toContain('available_at = CASE');
    expect(sql).toContain(
      'LEAST(30000 * POWER(2, GREATEST(attempts - 1, 0)), 900000)',
    );
    expect(sql).not.toContain('first_attempt_at');
    expect(sql).toContain("WHERE status = 'PROCESSING' AND heartbeat_at <=");
  });

  it('enqueues due events and deliveries after recovery', async () => {
    const { service, queue } = createService();

    await service.reconcile();

    expect(queue.enqueueEvents).toHaveBeenCalledWith(['Event00000001']);
    expect(queue.enqueueDeliveries).toHaveBeenCalledWith([
      { publicId: 'Deliv0000001', delayMs: 0 },
    ]);
  });

  it('keeps enqueueing deliveries when the event batch fails', async () => {
    const { service, queue } = createService();
    queue.enqueueEvents.mockRejectedValueOnce(new Error('valkey unavailable'));

    await service.reconcile();

    expect(queue.enqueueDeliveries).toHaveBeenCalledTimes(1);
  });

  it('hints the operations stream only when stale claims were actually reset', async () => {
    const quiet = createService();
    await quiet.service.reconcile();
    expect(quiet.realtime.adminChanged).not.toHaveBeenCalled();

    const recovered = createService();
    recovered.executeRaw.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    await recovered.service.reconcile();
    expect(recovered.realtime.adminChanged).toHaveBeenCalledTimes(1);
    expect(recovered.realtime.adminChanged).toHaveBeenCalledWith(
      'notification-operations',
    );
  });
});
