import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { createECDH } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NotificationItem } from '@hiresense/types';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { EmailService } from '../../infrastructure/email/email.service';
import type { NotificationAccessPolicy } from './notification-access.policy';
import type { NotificationQueueService } from './notification-queue.service';
import { NotificationDeliveryService } from './notification-delivery.service';
import { PushDeliveryError, type WebPushProvider } from './web-push.provider';

type UpdateManyArgs = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

function createMocks() {
  const deliveriesByKey = new Map<
    string,
    {
      id: bigint;
      publicId: string;
      status: string;
      availableAt: Date;
      deliveryKey: string;
    }
  >();
  const tx = {
    $queryRaw: jest.fn(async (..._args: unknown[]) => [
      {
        id: 10n,
        deliveryKey: 'push/sub-1/APPLICATION_SUBMITTED/1',
        firstAttemptAt: null as Date | null,
      },
    ]),
    notificationEvent: {
      update: jest.fn(async () => ({ id: 10n, attempts: 1 })),
      updateMany: jest.fn(async (_args: UpdateManyArgs) => ({ count: 1 })),
      findUnique: jest.fn(async () => null),
    },
    notificationDelivery: {
      findUnique: jest.fn(
        async ({ where }: { where: { deliveryKey: string } }) =>
          deliveriesByKey.get(where.deliveryKey) ?? null,
      ),
      findMany: jest.fn(async (_args: unknown): Promise<unknown[]> => []),
      createMany: jest.fn(async (_args: unknown) => ({ count: 0 })),
      create: jest.fn(
        async (args: {
          data: {
            deliveryKey: string;
            publicId?: string;
            status: string;
            availableAt: Date;
          };
        }) => {
          const item = {
            id: 100n,
            publicId: 'Deliv0000001',
            status: args.data.status,
            availableAt: args.data.availableAt,
            deliveryKey: args.data.deliveryKey,
          };
          deliveriesByKey.set(args.data.deliveryKey, item);
          return item;
        },
      ),
      update: jest.fn(async (_args: { data: Record<string, unknown> }) => ({
        id: 100n,
        attempts: 1,
        firstAttemptAt: new Date() as Date | null,
      })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      upsert: jest.fn(
        async (args: { create: { publicId?: string; availableAt: Date } }) => ({
          id: 100n,
          publicId: 'Deliv0000001',
          ...args.create,
        }),
      ),
    },
    notificationDeliveryItem: {
      upsert: jest.fn(async () => ({})),
      createMany: jest.fn(async (_args: unknown) => ({ count: 0 })),
    },
    notificationPreference: {
      findMany: jest.fn(async (_args: unknown): Promise<unknown[]> => []),
    },
    webPushSubscription: {
      findMany: jest.fn(async () => [
        {
          id: 1n,
          userId: 10n,
          publicId: 'Sub000000001',
          endpoint: 'https://fcm.googleapis.com/fcm/send/1',
          p256dh: 'p256',
          auth: 'auth',
          bindingId: 'b-1',
        },
      ]),
      update: jest.fn(async () => ({})),
    },
  };

  const eventUpdateMany = jest.fn(async (_args: UpdateManyArgs) => ({
    count: 1,
  }));
  const notificationFindMany = jest.fn(
    async (_args: { where: unknown }): Promise<unknown[]> => [],
  );

  const prisma = {
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    notificationEvent: {
      updateMany: eventUpdateMany,
    },
    notification: {
      findMany: notificationFindMany,
    },
    notificationPreference: {
      findMany: jest.fn(async (..._args: unknown[]) => []),
    },
    notificationDelivery: {
      findUnique: jest.fn(async () => null),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    authSession: {
      findFirst: jest.fn(async () => ({ id: 1n })),
    },
    webPushSubscription: {
      update: jest.fn(async () => ({})),
    },
  } as unknown as PrismaService;

  const policy = {
    actor: jest.fn(async () => ({
      id: 10n,
      roles: ['RECRUITER'],
      workspaces: ['recruiter'],
    })),
    visibleWhere: jest.fn(() => ({ userId: 10n })),
    project: jest.fn(
      async () =>
        ({
          id: 'Notif0000001',
          job: { title: 'Backend' },
        }) as unknown as NotificationItem,
    ),
    targetPath: jest.fn(async () => '/recruiter/applications/Applicat0001'),
    externalSourceCurrent: jest.fn((..._args: unknown[]) => true),
  } as unknown as NotificationAccessPolicy;

  const emailService = {
    send: jest.fn(async () => ({ providerMessageId: 'msg-resend-123' })),
  } as unknown as EmailService;

  const webPushProvider = {
    send: jest.fn(async () => ({ providerMessageId: 'fcm-msg-456' })),
  } as unknown as WebPushProvider;

  const queueService = {
    enqueueDeliveries: jest.fn(async () => undefined),
  } as unknown as NotificationQueueService;

  const configService = {
    get: jest.fn((_key: string) => undefined),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'email.publicWebUrl') return 'https://preview.example.test';
      throw new Error(`Unexpected config key: ${key}`);
    }),
  } as unknown as ConfigService;
  const realtime = {
    notificationRecipientsChanged: jest.fn(
      async (_eventId: bigint) => undefined,
    ),
    adminChanged: jest.fn(async (_stream: string) => undefined),
  };

  const service = new NotificationDeliveryService(
    prisma,
    policy,
    emailService,
    webPushProvider,
    queueService,
    configService,
    realtime as unknown as DomainRealtimePublisher,
  );

  return {
    service,
    prisma,
    tx,
    policy,
    emailService,
    webPushProvider,
    queueService,
    eventUpdateMany,
    notificationFindMany,
    realtime,
  };
}

function visibleNotification(
  id: bigint,
  publicId: string,
  readAt: Date | null = null,
  event: Record<string, unknown> = {},
) {
  return {
    id,
    publicId,
    readAt,
    event: { type: 'APPLICATION_SUBMITTED', payload: {}, ...event },
  };
}

function deliveryRecord(channel: 'PUSH' | 'EMAIL', notificationIds: bigint[]) {
  return {
    id: 100n,
    channel,
    workspace: 'recruiter',
    recipientUserId: 10n,
    deliveryKey: 'delivery/key/1',
    subscriptionId: channel === 'PUSH' ? 1n : null,
    recipient: {
      id: 10n,
      publicId: 'User00000001',
      email: 'recruiter@example.test',
      notificationLocale: 'vi',
      status: 'ACTIVE',
      deletedAt: null,
    },
    subscription:
      channel === 'PUSH'
        ? {
            id: 1n,
            sessionId: 5n,
            userId: 10n,
            endpoint: 'https://fcm.googleapis.com/1',
            p256dh: 'p',
            auth: 'a',
            revokedAt: null,
            expiresAt: null,
            bindingId: 'b-1',
          }
        : null,
    items: notificationIds.map((notificationId) => ({ notificationId })),
  };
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

describe('NotificationDeliveryService - Batching and Fanout Policy', () => {
  const originalEnv = { ...process.env };

  beforeAll(() => {
    const key = createECDH('prime256v1');
    key.generateKeys();
    process.env.BACKEND_NOTIFICATIONS_ENABLED = 'true';
    process.env.BACKEND_PUSH_ENABLED = 'true';
    process.env.BACKEND_PUSH_VAPID_PUBLIC_KEY = key
      .getPublicKey()
      .toString('base64url');
    process.env.BACKEND_PUSH_VAPID_PRIVATE_KEY = key
      .getPrivateKey()
      .toString('base64url');
    process.env.BACKEND_PUSH_VAPID_SUBJECT = 'https://hiresense.life';
  });

  afterAll(() => {
    process.env = originalEnv;
  });
  it('batches new application notifications into a single push delivery per device', async () => {
    const { service, tx } = createMocks();
    const eventCreatedAt = new Date('2026-11-14T10:00:15.000Z');
    const bucket = Math.floor(eventCreatedAt.getTime() / 60_000);
    const expectedKey = `push/Sub000000001/applications/Comp00000001/Job00000001/${bucket}`;

    tx.notificationEvent.findUnique.mockResolvedValueOnce({
      id: 10n,
      type: 'APPLICATION_SUBMITTED',
      createdAt: eventCreatedAt,
      actorUserId: 999n, // candidate actor
      companyId: 1n,
      jobId: 2n,
      company: { id: 1n, publicId: 'Comp00000001', name: 'Acme Corp' },
      job: { id: 2n, publicId: 'Job00000001' },
      notifications: [
        {
          id: 101n,
          publicId: 'Notif0000001',
          userId: 10n,
          workspace: 'recruiter',
          user: { status: 'ACTIVE' },
        },
        {
          id: 102n,
          publicId: 'Notif0000002',
          userId: 10n,
          workspace: 'recruiter',
          user: { status: 'ACTIVE' },
        },
      ],
    } as unknown as null);

    // First check finds no existing delivery

    await expect(service.fanoutEvent('Event00000001')).resolves.toBe(true);

    expect(tx.notificationDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deliveryKey: expectedKey,
          channel: 'PUSH',
          subscriptionId: 1n,
        }),
      }),
    );
    expect(tx.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 10n,
          status: 'PROCESSING',
          claimToken: expect.any(String),
        }),
        data: expect.objectContaining({
          status: 'SUCCEEDED',
          claimToken: null,
        }),
      }),
    );
  });

  it('fans out many recipients with one preference lookup, one subscription lookup and bulk delivery inserts', async () => {
    const { service, tx, queueService } = createMocks();
    const users = [10n, 11n, 12n];
    tx.notificationEvent.findUnique.mockResolvedValueOnce({
      id: 10n,
      type: 'APPLICATION_STAGE_CHANGED',
      createdAt: new Date('2026-11-14T10:00:15.000Z'),
      actorUserId: 999n,
      companyId: null,
      jobId: null,
      company: null,
      job: null,
      notifications: users.map((userId, index) => ({
        id: 200n + BigInt(index),
        publicId: `Notif000000${index}`,
        userId,
        workspace: 'candidate',
        user: { status: 'ACTIVE' },
      })),
    } as unknown as null);
    tx.webPushSubscription.findMany.mockResolvedValueOnce(
      users.map((userId, index) => ({
        id: 1n + BigInt(index),
        userId,
        publicId: `Sub00000000${index}`,
      })) as never,
    );
    // The first recipient's delivery already exists (e.g. a re-run).
    tx.notificationDelivery.findMany
      .mockResolvedValueOnce([
        {
          deliveryKey:
            'push/Sub000000000/APPLICATION_STAGE_CHANGED/Notif0000000',
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 51n,
          publicId: 'Deliv0000051',
          deliveryKey:
            'push/Sub000000001/APPLICATION_STAGE_CHANGED/Notif0000001',
        },
        {
          id: 52n,
          publicId: 'Deliv0000052',
          deliveryKey:
            'push/Sub000000002/APPLICATION_STAGE_CHANGED/Notif0000002',
        },
      ]);

    await expect(service.fanoutEvent('Event00000001')).resolves.toBe(true);

    expect(tx.notificationPreference.findMany).toHaveBeenCalledTimes(1);
    expect(tx.webPushSubscription.findMany).toHaveBeenCalledTimes(1);
    expect(tx.notificationDelivery.create).not.toHaveBeenCalled();
    expect(tx.notificationDelivery.createMany).toHaveBeenCalledTimes(1);
    const created = tx.notificationDelivery.createMany.mock.calls[0]![0] as {
      data: Array<{ deliveryKey: string }>;
      skipDuplicates: boolean;
    };
    expect(created.skipDuplicates).toBe(true);
    expect(created.data.map((row) => row.deliveryKey)).toEqual([
      'push/Sub000000001/APPLICATION_STAGE_CHANGED/Notif0000001',
      'push/Sub000000002/APPLICATION_STAGE_CHANGED/Notif0000002',
    ]);
    expect(tx.notificationDeliveryItem.createMany).toHaveBeenCalledWith({
      data: [
        { deliveryId: 51n, notificationId: 201n },
        { deliveryId: 52n, notificationId: 202n },
      ],
      skipDuplicates: true,
    });
    expect(queueService.enqueueDeliveries).toHaveBeenCalledWith([
      { publicId: 'Deliv0000051', delayMs: 0 },
      { publicId: 'Deliv0000052', delayMs: 0 },
    ]);
  });

  it('claims only due PENDING events and re-locks the row under its claim token', async () => {
    const { service, tx } = createMocks();
    tx.notificationEvent.findUnique.mockResolvedValueOnce({
      id: 10n,
      notifications: [],
    } as unknown as null);

    await service.fanoutEvent('Event00000001');

    const claimSql = sqlText(tx.$queryRaw.mock.calls[0]![0]);
    expect(claimSql).toContain("status = 'PENDING'");
    expect(claimSql).toContain('next_attempt_at <= NOW()');
    const lockSql = sqlText(tx.$queryRaw.mock.calls[1]![0]);
    expect(lockSql).toContain("status = 'PROCESSING'");
    expect(lockSql).toContain('claim_token');
    expect(lockSql).toContain('FOR UPDATE');
  });

  it('creates no deliveries and does not finalize when the claim token is stale', async () => {
    const { service, tx, eventUpdateMany } = createMocks();
    tx.$queryRaw
      .mockResolvedValueOnce([
        { id: 10n, deliveryKey: '', firstAttemptAt: null },
      ])
      .mockResolvedValueOnce([]);

    await expect(service.fanoutEvent('Event00000001')).resolves.toBe(false);

    expect(tx.notificationEvent.findUnique).not.toHaveBeenCalled();
    expect(tx.notificationDelivery.create).not.toHaveBeenCalled();
    expect(tx.notificationEvent.updateMany).not.toHaveBeenCalled();
    expect(eventUpdateMany).not.toHaveBeenCalled();
  });

  it('returns false without claiming when no due pending event exists', async () => {
    const { service, tx } = createMocks();
    tx.$queryRaw.mockResolvedValueOnce([]);

    await expect(service.fanoutEvent('Event00000001')).resolves.toBe(false);
    expect(tx.notificationEvent.update).not.toHaveBeenCalled();
  });

  it('hints in-app recipients once the fan-out transaction completed, regardless of push delivery settings', async () => {
    process.env.BACKEND_PUSH_ENABLED = 'false';
    try {
      const { service, tx, realtime } = createMocks();
      tx.notificationEvent.findUnique.mockResolvedValueOnce({
        id: 10n,
        type: 'APPLICATION_SUBMITTED',
        createdAt: new Date(),
        actorUserId: 999n,
        companyId: 1n,
        jobId: 2n,
        company: { id: 1n, publicId: 'Comp00000001', name: 'Acme Corp' },
        job: { id: 2n, publicId: 'Job00000001' },
        notifications: [
          {
            id: 101n,
            publicId: 'Notif0000001',
            userId: 10n,
            workspace: 'recruiter',
            user: { status: 'ACTIVE' },
          },
        ],
      } as unknown as null);

      await expect(service.fanoutEvent('Event00000001')).resolves.toBe(true);
      expect(realtime.notificationRecipientsChanged).toHaveBeenCalledTimes(1);
      expect(realtime.notificationRecipientsChanged).toHaveBeenCalledWith(10n);
      expect(realtime.adminChanged).toHaveBeenCalledWith(
        'notification-operations',
      );
    } finally {
      process.env.BACKEND_PUSH_ENABLED = 'true';
    }
  });

  it('does not hint recipients when the claim was lost or the fan-out failed', async () => {
    const stale = createMocks();
    stale.tx.$queryRaw
      .mockResolvedValueOnce([
        { id: 10n, deliveryKey: '', firstAttemptAt: null },
      ])
      .mockResolvedValueOnce([]);
    await expect(stale.service.fanoutEvent('Event00000001')).resolves.toBe(
      false,
    );
    expect(stale.realtime.notificationRecipientsChanged).not.toHaveBeenCalled();

    const failing = createMocks();
    failing.tx.notificationEvent.findUnique.mockRejectedValueOnce(
      new Error('db down'),
    );
    await expect(failing.service.fanoutEvent('Event00000001')).rejects.toThrow(
      'db down',
    );
    expect(
      failing.realtime.notificationRecipientsChanged,
    ).not.toHaveBeenCalled();
    // Recording the failure changed the event row, so operations still refresh.
    expect(failing.realtime.adminChanged).toHaveBeenCalledWith(
      'notification-operations',
    );
  });

  it('hints operations only when a delivery write changed a row', async () => {
    const changed = createMocks();
    jest
      .mocked(changed.prisma.notificationDelivery.updateMany)
      .mockResolvedValue({ count: 1 });
    changed.tx.notificationDelivery.update.mockResolvedValueOnce({
      id: 100n,
      attempts: 1,
      firstAttemptAt: new Date(),
    });
    await changed.service.processDelivery('Deliv0000001');
    expect(changed.realtime.adminChanged).toHaveBeenCalledWith(
      'notification-operations',
    );

    const unchanged = createMocks();
    jest
      .mocked(unchanged.prisma.notificationDelivery.updateMany)
      .mockResolvedValue({ count: 0 });
    unchanged.tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      unchanged.service.processDelivery('Deliv0000001'),
    ).resolves.toBe(false);
    expect(unchanged.realtime.adminChanged).not.toHaveBeenCalled();
  });

  it('returns a failed fan-out to PENDING with exponential backoff and rethrows the original error', async () => {
    const { service, tx, eventUpdateMany } = createMocks();
    tx.notificationEvent.update.mockResolvedValueOnce({ id: 10n, attempts: 3 });
    const failure = new Error('database unavailable');
    tx.notificationEvent.findUnique.mockRejectedValueOnce(failure);

    const before = Date.now();
    await expect(service.fanoutEvent('Event00000001')).rejects.toBe(failure);
    const after = Date.now();

    expect(eventUpdateMany).toHaveBeenCalledTimes(1);
    const args = eventUpdateMany.mock.calls[0]![0];
    expect(args.where).toEqual(
      expect.objectContaining({
        id: 10n,
        status: 'PROCESSING',
        claimToken: expect.any(String),
      }),
    );
    expect(args.data).toEqual(
      expect.objectContaining({
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        lastErrorCode: 'FANOUT_FAILED',
      }),
    );
    const dueAt = (args.data.nextAttemptAt as Date).getTime();
    expect(dueAt).toBeGreaterThanOrEqual(before + 120_000);
    expect(dueAt).toBeLessThanOrEqual(after + 120_000);
  });

  it('marks the event FAILED once the eighth attempt fails', async () => {
    const { service, tx, eventUpdateMany } = createMocks();
    tx.notificationEvent.update.mockResolvedValueOnce({ id: 10n, attempts: 8 });
    tx.notificationEvent.findUnique.mockRejectedValueOnce(
      new Error('still broken'),
    );

    await expect(service.fanoutEvent('Event00000001')).rejects.toThrow(
      'still broken',
    );

    const args = eventUpdateMany.mock.calls[0]![0];
    expect(args.data).toEqual({
      status: 'FAILED',
      claimToken: null,
      heartbeatAt: null,
      lastErrorCode: 'FANOUT_RETRIES_EXHAUSTED',
    });
  });

  it('caps fan-out backoff at fifteen minutes', async () => {
    const { service, tx, eventUpdateMany } = createMocks();
    tx.notificationEvent.update.mockResolvedValueOnce({ id: 10n, attempts: 7 });
    tx.notificationEvent.findUnique.mockRejectedValueOnce(new Error('boom'));

    const before = Date.now();
    await expect(service.fanoutEvent('Event00000001')).rejects.toThrow('boom');

    const dueAt = (
      eventUpdateMany.mock.calls[0]![0].data.nextAttemptAt as Date
    ).getTime();
    expect(dueAt - before).toBeGreaterThanOrEqual(900_000);
    expect(dueAt - before).toBeLessThan(900_000 + 5_000);
  });

  it('preserves the original fan-out error when recording the failure also fails', async () => {
    const { service, tx, eventUpdateMany } = createMocks();
    const failure = new Error('fanout failure');
    tx.notificationEvent.findUnique.mockRejectedValueOnce(failure);
    eventUpdateMany.mockRejectedValueOnce(new Error('record failure'));

    await expect(service.fanoutEvent('Event00000001')).rejects.toBe(failure);
  });

  it('marks push delivery SKIPPED and revokes subscription on 410 Gone', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    jest
      .mocked(webPushProvider.send)
      .mockRejectedValueOnce(
        new PushDeliveryError(
          'PUSH_SUBSCRIPTION_EXPIRED',
          'Unsubscribed',
          false,
          410,
        ),
      );
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValue(deliveryRecord('PUSH', [1n]) as unknown as null);

    const handled = await service.processDelivery('Deliv0000001');
    expect(handled).toBe(true);
    expect(prisma.webPushSubscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ revokedAt: expect.any(Date) }),
      }),
    );
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED' }),
      }),
    );
  });

  it('retries transient provider failure with exponential backoff when attempts < 8', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    jest
      .mocked(webPushProvider.send)
      .mockRejectedValueOnce(
        new PushDeliveryError(
          'PUSH_PROVIDER_TRANSIENT',
          'Gateway timeout',
          true,
          504,
        ),
      );
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    const handled = await service.processDelivery('Deliv0000001');
    expect(handled).toBe(false);
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PENDING',
          claimToken: null,
          availableAt: expect.any(Date),
        }),
      }),
    );
  });

  it('skips delivery when all linked notifications have already been read in-app', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', new Date()),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await service.processDelivery('Deliv0000001');
    expect(webPushProvider.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED' }),
      }),
    );
  });
});

describe('NotificationDeliveryService - send-time visibility and retry window', () => {
  it('queries freshly authorized notifications restricted to the delivery items', async () => {
    const { service, prisma, policy, notificationFindMany } = createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(
        deliveryRecord('PUSH', [1n, 2n]) as unknown as null,
      );

    await service.processDelivery('Deliv0000001');

    expect(policy.visibleWhere).toHaveBeenCalledWith(
      expect.objectContaining({ id: 10n }),
    );
    expect(notificationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ userId: 10n }, { id: { in: [1n, 2n] } }] },
      }),
    );
  });

  it('sends a mixed push batch using only items that are still visible and unread', async () => {
    const { service, prisma, webPushProvider, notificationFindMany, policy } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', new Date()),
      visibleNotification(2n, 'Notif0000002'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(
        deliveryRecord('PUSH', [1n, 2n, 3n]) as unknown as null,
      );

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(webPushProvider.send).toHaveBeenCalledTimes(1);
    const payload = jest.mocked(webPushProvider.send).mock.calls[0]![1];
    expect(payload.kind).toBe('SINGLE');
    expect(payload.notificationId).toBe('Notif0000002');
    expect(jest.mocked(policy.project).mock.calls[0]![0]).toEqual(
      expect.objectContaining({ publicId: 'Notif0000002' }),
    );
  });

  it('counts only surviving items in a batch push', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
      visibleNotification(2n, 'Notif0000002'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(
        deliveryRecord('PUSH', [1n, 2n, 3n]) as unknown as null,
      );

    await service.processDelivery('Deliv0000001');

    const payload = jest.mocked(webPushProvider.send).mock.calls[0]![1];
    expect(payload.kind).toBe('BATCH');
    expect(payload.body).toContain('2 ');
  });

  it('drops push items whose preference was disabled after fan-out and renders from survivors', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', null, { jobId: 7n }),
      visibleNotification(2n, 'Notif0000002', null, { jobId: 8n }),
    ]);
    jest.mocked(prisma.notificationPreference.findMany).mockResolvedValueOnce([
      {
        scopeKey: 'JOB:7',
        companyId: null,
        jobId: 7n,
        pushEnabled: false,
        emailEnabled: null,
      },
    ] as never);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(
        deliveryRecord('PUSH', [1n, 2n]) as unknown as null,
      );

    await service.processDelivery('Deliv0000001');

    expect(prisma.notificationPreference.findMany).toHaveBeenCalledTimes(1);
    const payload = jest.mocked(webPushProvider.send).mock.calls[0]![1];
    expect(payload.kind).toBe('SINGLE');
    expect(payload.notificationId).toBe('Notif0000002');
  });

  it('skips push without a provider call when every item is disabled', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', null, { companyId: 3n }),
    ]);
    jest.mocked(prisma.notificationPreference.findMany).mockResolvedValueOnce([
      {
        scopeKey: 'GLOBAL',
        companyId: null,
        jobId: null,
        pushEnabled: false,
        emailEnabled: null,
      },
    ] as never);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(webPushProvider.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          lastErrorCode: 'NOTIFICATION_PREFERENCE_DISABLED',
        }),
      }),
    );
  });

  it('skips email without render or send when the preference is disabled', async () => {
    const { service, prisma, emailService, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest.mocked(prisma.notificationPreference.findMany).mockResolvedValueOnce([
      {
        scopeKey: 'GLOBAL',
        companyId: null,
        jobId: null,
        pushEnabled: null,
        emailEnabled: false,
      },
    ] as never);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(emailService.send).not.toHaveBeenCalled();
  });

  it('permanently skips a push whose stored destination is rejected', async () => {
    const { service, prisma, webPushProvider, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest
      .mocked(webPushProvider.send)
      .mockRejectedValueOnce(
        new PushDeliveryError('PUSH_DESTINATION_INVALID', 'rejected', false),
      );
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          lastErrorCode: 'PUSH_DESTINATION_INVALID',
        }),
      }),
    );
  });

  it('skips push with NOTIFICATION_NOT_VISIBLE and no provider call when no item survives', async () => {
    const { service, prisma, webPushProvider } = createMocks();
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(webPushProvider.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          lastErrorCode: 'NOTIFICATION_NOT_VISIBLE',
        }),
      }),
    );
  });

  it('skips email with NOTIFICATION_NOT_VISIBLE when the source is no longer current', async () => {
    const { service, prisma, emailService, notificationFindMany, policy } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001'),
    ]);
    jest.mocked(policy.externalSourceCurrent).mockReturnValue(false);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(emailService.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          lastErrorCode: 'NOTIFICATION_NOT_VISIBLE',
        }),
      }),
    );
  });

  it('sends email from the surviving visible item with links on the configured web origin', async () => {
    const { service, prisma, emailService, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(2n, 'Notif0000002'),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(
        deliveryRecord('EMAIL', [1n, 2n]) as unknown as null,
      );

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(emailService.send).toHaveBeenCalledTimes(1);
    const sent = jest.mocked(emailService.send).mock.calls[0]![0];
    expect(sent.to).toBe('recruiter@example.test');
    expect(sent.idempotencyKey).toBe('delivery/key/1');
    const cta =
      'https://preview.example.test/recruiter/applications/Applicat0001';
    expect(sent.html).toContain(`href="${cta}"`);
    expect(sent.text).toContain(cta);
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUCCEEDED' }),
      }),
    );
  });

  it('shows a human-readable stage instead of the raw stage code', async () => {
    const { service, prisma, emailService, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', null, {
        type: 'APPLICATION_STAGE_CHANGED',
        payload: { stageCode: 'OFFER' },
      }),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await service.processDelivery('Deliv0000001');

    const sent = jest.mocked(emailService.send).mock.calls[0]![0];
    expect(sent.text).toContain('Đề nghị');
    expect(sent.text).not.toContain('OFFER');
    expect(sent.html).not.toContain('OFFER');
  });

  it('formats the interview time in the interview time zone', async () => {
    const { service, prisma, emailService, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', null, {
        type: 'INTERVIEW_RESCHEDULED',
        interview: {
          startsAt: new Date('2026-12-01T02:00:00Z'),
          endsAt: new Date('2026-12-01T03:00:00Z'),
          timezone: 'Asia/Ho_Chi_Minh',
        },
      }),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await service.processDelivery('Deliv0000001');

    const sent = jest.mocked(emailService.send).mock.calls[0]![0];
    expect(sent.text).toContain('09:00 – 10:00');
    expect(sent.text).toContain('Asia/Ho_Chi_Minh');
  });

  it('fails permanently without sending when the email cannot be rendered', async () => {
    const { service, prisma, emailService, notificationFindMany } =
      createMocks();
    notificationFindMany.mockResolvedValueOnce([
      visibleNotification(1n, 'Notif0000001', null, {
        type: 'INTERVIEW_CONFIRMED',
      }),
    ]);
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(false);

    expect(emailService.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          lastErrorCode: 'EMAIL_TEMPLATE_INPUT_INVALID',
        }),
      }),
    );
  });

  it('treats a recipient disabled after the first read as SKIPPED, not a failure', async () => {
    const { service, prisma, policy, webPushProvider } = createMocks();
    jest
      .mocked(policy.actor)
      .mockRejectedValueOnce(new NotFoundException('Account not found'));
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(true);

    expect(webPushProvider.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED' }),
      }),
    );
  });

  it('still fails delivery for unexpected actor lookup errors', async () => {
    const { service, prisma, policy } = createMocks();
    jest.mocked(policy.actor).mockRejectedValueOnce(new Error('database down'));
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('PUSH', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(false);

    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('never overwrites first_attempt_at once it is set', async () => {
    const { service, tx } = createMocks();
    const firstAttemptAt = new Date('2026-11-14T00:00:00.000Z');
    tx.$queryRaw.mockResolvedValueOnce([
      { id: 10n, deliveryKey: 'k', firstAttemptAt },
    ]);

    await service.processDelivery('Deliv0000001');

    expect(sqlText(tx.$queryRaw.mock.calls[0]![0])).toContain(
      'first_attempt_at',
    );
    expect(
      tx.notificationDelivery.update.mock.calls[0]![0].data.firstAttemptAt,
    ).toBe(firstAttemptAt);
  });

  it('sets first_attempt_at on the first claim', async () => {
    const { service, tx } = createMocks();

    const before = Date.now();
    await service.processDelivery('Deliv0000001');

    const claimedAt = tx.notificationDelivery.update.mock.calls[0]![0].data
      .firstAttemptAt as Date;
    expect(claimedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('refuses an email attempt beyond the idempotency window without sending', async () => {
    const { service, prisma, tx, emailService } = createMocks();
    const t0 = new Date(Date.now() - 24 * 3600_000);
    tx.notificationDelivery.update.mockResolvedValueOnce({
      id: 100n,
      attempts: 3,
      firstAttemptAt: t0,
    });
    jest
      .mocked(prisma.notificationDelivery.findUnique)
      .mockResolvedValueOnce(deliveryRecord('EMAIL', [1n]) as unknown as null);

    await expect(service.processDelivery('Deliv0000001')).resolves.toBe(false);

    expect(emailService.send).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          lastErrorCode: 'EMAIL_IDEMPOTENCY_WINDOW_EXPIRED',
        }),
      }),
    );
  });
});
