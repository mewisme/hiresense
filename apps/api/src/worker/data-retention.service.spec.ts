import { Prisma } from '../generated/prisma/client';
import { resolveRetentionConfig } from '../config/retention.config';
import { DataRetentionService } from './data-retention.service';

const NOW = new Date('2026-12-02T00:00:00.000Z');

function sqlText(statement: Prisma.Sql): string {
  return statement.sql.replace(/\s+/g, ' ');
}

function build(options: {
  executeRaw?: jest.Mock;
  findMany?: jest.Mock;
  deleteFile?: jest.Mock;
}) {
  const prisma = {
    $executeRaw: options.executeRaw ?? jest.fn().mockResolvedValue(0),
    fileObject: {
      findMany: options.findMany ?? jest.fn().mockResolvedValue([]),
    },
  };
  const files = { delete: options.deleteFile ?? jest.fn() };
  const metrics = { observeRetentionDeleted: jest.fn() };
  const service = new DataRetentionService(
    prisma as never,
    files as never,
    metrics as never,
  );
  return { service, prisma, files, metrics };
}

describe('resolveRetentionConfig', () => {
  it('defaults keep audit events forever and run daily', () => {
    expect(resolveRetentionConfig({})).toMatchObject({
      enabled: true,
      intervalMs: 86_400_000,
      batchSize: 1000,
      notificationDays: 90,
      auditDays: 0,
    });
  });

  it('rejects out-of-range values', () => {
    expect(() =>
      resolveRetentionConfig({ WORKER_RETENTION_BATCH_SIZE: '0' }),
    ).toThrow('WORKER_RETENTION_BATCH_SIZE');
    expect(() =>
      resolveRetentionConfig({ WORKER_RETENTION_ENABLED: 'yes' }),
    ).toThrow('WORKER_RETENTION_ENABLED');
  });
});

describe('DataRetentionService', () => {
  const config = {
    ...resolveRetentionConfig({}),
    batchSize: 2,
    maxBatches: 3,
  };

  it('purges FK-ordered targets and never touches audit events by default', async () => {
    const { service, prisma } = build({});

    await service.run(NOW, config);

    const tables = prisma.$executeRaw.mock.calls.map(
      ([statement]: [Prisma.Sql]) =>
        /DELETE FROM (\w+)/.exec(sqlText(statement))![1],
    );
    expect(tables).toEqual([
      'notification_deliveries',
      'notification_events',
      'auth_sessions',
      'auth_tokens',
      'embedding_records',
    ]);
  });

  it('deletes audit events only when a retention window is configured', async () => {
    const { service, prisma } = build({});

    await service.run(NOW, { ...config, auditDays: 400 });

    const last = prisma.$executeRaw.mock.calls.at(-1)![0] as Prisma.Sql;
    expect(sqlText(last)).toContain('DELETE FROM audit_events');
    expect(last.values[0]).toEqual(new Date('2025-10-28T00:00:00.000Z'));
  });

  it('loops full batches up to the cap and stops on a short batch', async () => {
    const executeRaw = jest
      .fn()
      // first target: always full, bounded by maxBatches
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      // second target: short batch ends the loop
      .mockResolvedValueOnce(1)
      .mockResolvedValue(0);
    const { service, metrics } = build({ executeRaw });

    const summary = await service.run(NOW, config);

    expect(summary.notification_deliveries).toBe(6);
    expect(summary.notification_events).toBe(1);
    expect(metrics.observeRetentionDeleted).toHaveBeenCalledWith(
      'notification_deliveries',
      6,
    );
  });

  it('keeps purging other targets when one fails', async () => {
    const executeRaw = jest
      .fn()
      .mockRejectedValueOnce(new Error('lock timeout'))
      .mockResolvedValue(0);
    const { service } = build({ executeRaw });

    const summary = await service.run(NOW, config);

    expect(summary).not.toHaveProperty('notification_deliveries');
    expect(summary).toHaveProperty('notification_events', 0);
    expect(executeRaw).toHaveBeenCalledTimes(5);
  });

  it('removes stale uploads through storage and skips ones that fail', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 1n }, { id: 2n }])
      .mockResolvedValueOnce([{ id: 3n }]);
    const deleteFile = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('r2 down'))
      .mockResolvedValueOnce(undefined);
    const { service } = build({ findMany, deleteFile });

    const summary = await service.run(NOW, config);

    expect(summary.file_objects).toBe(2);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      status: 'UPLOADING',
      createdAt: { lt: new Date('2026-12-01T00:00:00.000Z') },
      id: { gt: 0n },
    });
    expect(findMany.mock.calls[1][0].where.id).toEqual({ gt: 2n });
  });

  it('ignores overlapping runs', async () => {
    const gate = Promise.withResolvers<number>();
    const executeRaw = jest.fn(() => gate.promise);
    const { service } = build({ executeRaw });

    const first = service.run(NOW, config);
    const second = await service.run(NOW, config);
    gate.resolve(0);
    await first;

    expect(second).toEqual({});
  });
});
