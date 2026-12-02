import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { AuditService } from '../audit/audit.service';
import type {
  NotificationAccessPolicy,
  NotificationActor,
} from './notification-access.policy';
import { NotificationsService } from './notifications.service';

const ACTOR: NotificationActor = {
  id: 100n,
  roles: ['CANDIDATE', 'RECRUITER'],
  workspaces: ['candidate', 'recruiter'],
};

const ADMIN_ACTOR: NotificationActor = {
  id: 1n,
  roles: ['ADMIN'],
  workspaces: ['candidate', 'recruiter', 'admin'],
};

function createMocks() {
  const tx = {
    authSession: {
      findFirst: jest.fn(async () => ({
        id: 50n,
        userId: 100n,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      })),
    },
    webPushSubscription: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(
        async (args: { data: { bindingId: string; origin: string } }) => ({
          id: 1n,
          publicId: 'Sub000000001',
          bindingId: args.data.bindingId,
          origin: args.data.origin,
        }),
      ),
      update: jest.fn(
        async (args: { data: { bindingId?: string; origin?: string } }) => ({
          id: 1n,
          publicId: 'Sub000000001',
          bindingId: args.data.bindingId ?? 'binding-1',
          origin: args.data.origin ?? 'https://hiresense.life',
        }),
      ),
    },
    notificationDelivery: {
      updateMany: jest.fn(async () => ({ count: 2 })),
    },
  };

  const prisma = {
    $transaction: jest.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
    user: {
      findUnique: jest.fn(async () => ({ notificationLocale: 'vi' })),
      update: jest.fn(
        async ({ data }: { data: { notificationLocale: string } }) => ({
          notificationLocale: data.notificationLocale,
        }),
      ),
    },
    notification: {
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      update: jest.fn(async ({ data }: { data: { readAt: Date } }) => ({
        readAt: data.readAt,
      })),
      updateMany: jest.fn(async () => ({ count: 5 })),
    },
    notificationPreference: {
      findMany: jest.fn(async () => []),
      upsert: jest.fn(async () => ({})),
    },
    company: {
      findFirst: jest.fn(async () => ({ id: 10n })),
    },
    job: {
      findFirst: jest.fn(async () => ({
        id: 20n,
        company: { id: 10n, publicId: 'Company00001' },
      })),
    },
    companyMembership: {
      findFirst: jest.fn(async () => null),
    },
    webPushSubscription: {
      findFirst: jest.fn(async () => null),
      update: jest.fn(async () => ({})),
    },
    notificationDelivery: {
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  } as unknown as PrismaService;

  const policy = {
    actor: jest.fn(async () => ACTOR),
    visibleWhere: jest.fn(() => ({ userId: ACTOR.id })),
    findVisible: jest.fn(async () => ({
      actor: ACTOR,
      row: { id: 1n, publicId: 'Notif0000001', readAt: null },
    })),
    project: jest.fn(
      async () => ({ id: 'Notif0000001' }) as unknown as NotificationItem,
    ),
    targetPath: jest.fn(async () => '/candidate/applications/Applicat0001'),
  } as unknown as NotificationAccessPolicy;

  const auditService = {
    record: jest.fn(async () => ({ id: 99n })),
  } as unknown as AuditService;

  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'cors.allowedOrigins')
        return ['https://hiresense.life', 'http://localhost:3000'];
      return undefined;
    }),
  } as unknown as ConfigService;

  const realtime = {
    userChanged: jest.fn(
      async (_userId: string, _resource: string) => undefined,
    ),
  };
  const service = new NotificationsService(
    prisma,
    policy,
    auditService,
    configService,
    realtime as unknown as DomainRealtimePublisher,
  );

  return { service, prisma, policy, auditService, configService, tx, realtime };
}

describe('NotificationsService - Permissions and Lifecycle', () => {
  it('rejects listing notifications for an unassigned workspace', async () => {
    const { service } = createMocks();
    await expect(
      service.list(ACTOR, {
        workspace: 'admin',
        page: 1,
        limit: 20,
        readStatus: 'ALL',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks single notification as read idempotently and returns targetPath', async () => {
    const { service, prisma, policy } = createMocks();
    const result = await service.read(100n, 'Notif0000001');
    expect(policy.findVisible).toHaveBeenCalledWith(100n, 'Notif0000001');
    expect(prisma.notification.update).toHaveBeenCalled();
    expect(result.targetPath).toBe('/candidate/applications/Applicat0001');
    expect(result.readAt).toBeDefined();
  });

  it('hints the actor to refetch notifications after read, but not for an already-read item', async () => {
    const { service, prisma, policy, realtime } = createMocks();
    jest
      .mocked(prisma.user.findUnique)
      .mockResolvedValueOnce({ publicId: 'User00000100' } as never);
    await service.read(100n, 'Notif0000001');
    expect(realtime.userChanged).toHaveBeenCalledTimes(1);
    expect(realtime.userChanged).toHaveBeenCalledWith(
      'User00000100',
      'notifications',
    );

    realtime.userChanged.mockClear();
    jest.mocked(policy.findVisible).mockResolvedValueOnce({
      actor: ACTOR,
      row: { id: 1n, publicId: 'Notif0000001', readAt: new Date() },
    } as never);
    await service.read(100n, 'Notif0000001');
    expect(realtime.userChanged).not.toHaveBeenCalled();
  });

  it('keeps the read successful when the realtime hint cannot be produced', async () => {
    const { service, prisma, realtime } = createMocks();
    jest
      .mocked(prisma.user.findUnique)
      .mockRejectedValueOnce(new Error('db blip'));
    await expect(service.read(100n, 'Notif0000001')).resolves.toMatchObject({
      targetPath: '/candidate/applications/Applicat0001',
    });
    expect(realtime.userChanged).not.toHaveBeenCalled();
  });

  it('hints the actor after read-all only when rows changed', async () => {
    const { service, prisma, realtime } = createMocks();
    jest
      .mocked(prisma.user.findUnique)
      .mockResolvedValueOnce({ publicId: 'User00000100' } as never);
    await service.readAll(ACTOR, { before: new Date().toISOString() });
    expect(realtime.userChanged).toHaveBeenCalledWith(
      'User00000100',
      'notifications',
    );

    realtime.userChanged.mockClear();
    jest
      .mocked(prisma.notification.updateMany)
      .mockResolvedValueOnce({ count: 0 });
    await service.readAll(ACTOR, { before: new Date().toISOString() });
    expect(realtime.userChanged).not.toHaveBeenCalled();
  });

  it('updates unread notifications with before cutoff in readAll', async () => {
    const { service, prisma } = createMocks();
    const cutoff = new Date().toISOString();
    const result = await service.readAll(ACTOR, { before: cutoff });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({ createdAt: { lte: expect.any(Date) } }),
            { readAt: null },
          ]),
        }),
      }),
    );
    expect(result.updatedCount).toBe(5);
  });

  describe('push subscriptions', () => {
    const validP256dh = Buffer.alloc(65, 4).toString('base64url');
    const validAuth = Buffer.alloc(16, 7).toString('base64url');

    it('rejects push endpoint with non-whitelisted domain or IP', async () => {
      const { service } = createMocks();
      await expect(
        service.bindPushSubscription(100n, 50n, 'https://hiresense.life', {
          origin: 'https://hiresense.life',
          subscription: {
            endpoint: 'https://evil.example.com/push/123',
            keys: { p256dh: validP256dh, auth: validAuth },
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.bindPushSubscription(100n, 50n, 'https://hiresense.life', {
          origin: 'https://hiresense.life',
          subscription: {
            endpoint: 'https://192.168.1.1/push/123',
            keys: { p256dh: validP256dh, auth: validAuth },
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects non-canonical push endpoints before any write', async () => {
      const { service, tx } = createMocks();
      for (const endpoint of [
        'https://FCM.googleapis.com/fcm/send/abc',
        'https://fcm.googleapis.com:443/fcm/send/abc',
        'https://fcm.googleapis.com',
        'https://fcm.googleapis.com/fcm/send/abc#frag',
        'https://user:pw@fcm.googleapis.com/fcm/send/abc',
      ]) {
        await expect(
          service.bindPushSubscription(100n, 50n, 'https://hiresense.life', {
            origin: 'https://hiresense.life',
            subscription: {
              endpoint,
              keys: { p256dh: validP256dh, auth: validAuth },
            },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(tx.webPushSubscription.create).not.toHaveBeenCalled();
    });

    it('accepts valid FCM push subscription and binds to current session', async () => {
      const { service, tx, auditService } = createMocks();
      const result = await service.bindPushSubscription(
        100n,
        50n,
        'https://hiresense.life',
        {
          origin: 'https://hiresense.life',
          subscription: {
            endpoint: 'https://fcm.googleapis.com/fcm/send/device-token-123',
            keys: { p256dh: validP256dh, auth: validAuth },
          },
        },
      );

      expect(tx.webPushSubscription.create).toHaveBeenCalled();
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PUSH_SUBSCRIPTION_CREATED' }),
        expect.anything(),
      );
      expect(result.id).toBe('Sub000000001');
    });

    it('rejects subscription bind with 409 PUSH_SUBSCRIPTION_ACCOUNT_MISMATCH when endpoint belongs to another user', async () => {
      const { service, tx } = createMocks();
      tx.webPushSubscription.findUnique.mockResolvedValueOnce({
        id: 10n,
        userId: 999n, // different user
        sessionId: 20n,
        bindingId: 'old-binding',
      } as unknown as null);

      await expect(
        service.bindPushSubscription(100n, 50n, 'https://hiresense.life', {
          origin: 'https://hiresense.life',
          subscription: {
            endpoint: 'https://fcm.googleapis.com/fcm/send/shared-device',
            keys: { p256dh: validP256dh, auth: validAuth },
          },
        }),
      ).rejects.toThrow('PUSH_SUBSCRIPTION_ACCOUNT_MISMATCH');
    });

    it('rotates bindingId when re-binding existing endpoint from a different session of the same user', async () => {
      const { service, tx, auditService } = createMocks();
      tx.webPushSubscription.findUnique.mockResolvedValueOnce({
        id: 10n,
        userId: 100n, // same user
        sessionId: 40n, // different session
        bindingId: 'old-binding-uuid',
      } as unknown as null);

      await service.bindPushSubscription(100n, 50n, 'https://hiresense.life', {
        origin: 'https://hiresense.life',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/shared-device',
          keys: { p256dh: validP256dh, auth: validAuth },
        },
      });

      expect(tx.webPushSubscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sessionId: 50n,
            bindingId: expect.not.stringMatching('old-binding-uuid'),
          }),
        }),
      );
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PUSH_SUBSCRIPTION_REBOUND',
          metadata: { bindingRotated: true },
        }),
        expect.anything(),
      );
    });
  });

  describe('preferences', () => {
    it('rejects follow override from non-admin recruiter', async () => {
      const { service } = createMocks();
      await expect(
        service.updatePreferences(ACTOR.id, ACTOR, {
          workspace: 'recruiter',
          companyId: 'Company00001',
          follow: true,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows follow override for global admin without active company membership', async () => {
      const { service, prisma, auditService } = createMocks();
      await service.updatePreferences(ADMIN_ACTOR.id, ADMIN_ACTOR, {
        workspace: 'recruiter',
        companyId: 'Company00001',
        follow: true,
      });

      expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            workspace: 'recruiter',
            scopeKey: 'COMPANY/Company00001',
            follow: true,
          }),
        }),
      );
      expect(auditService.record).toHaveBeenCalled();
    });

    it('rejects operations alert configuration from non-admin or non-global scope', async () => {
      const { service } = createMocks();
      await expect(
        service.updatePreferences(ACTOR.id, ACTOR, {
          workspace: 'admin',
          operationsEnabled: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.updatePreferences(ADMIN_ACTOR.id, ADMIN_ACTOR, {
          workspace: 'admin',
          companyId: 'Company00001',
          operationsEnabled: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
