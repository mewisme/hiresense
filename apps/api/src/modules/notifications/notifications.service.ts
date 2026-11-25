import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type {
  NotificationGlobalPreferences,
  NotificationItem,
  NotificationPreferenceOverride,
  NotificationPreferencesResponse,
  NotificationsResponse,
  NotificationWorkspace,
} from '@hiresense/types';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { resolveNotificationsConfig } from '../../config/notifications.config';
import { AuditService } from '../audit/audit.service';
import { hasRoleAccess } from '../auth/utils/role.util';
import {
  NotificationAccessPolicy,
  notificationInclude,
  type NotificationActor,
} from './notification-access.policy';
import type {
  NotificationsQueryDto,
  NotificationsReadAllDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-api.dto';
import type { CreatePushSubscriptionDto } from './dto/push-subscription.dto';

const ALLOWED_PUSH_HOSTS: Record<string, true> = {
  'fcm.googleapis.com': true,
  'updates.push.services.mozilla.com': true,
  'web.push.apple.com': true,
};

function isAllowedPushHost(hostname: string): boolean {
  if (
    isIP(hostname) ||
    hostname.startsWith('[') ||
    hostname.includes('localhost')
  )
    return false;
  const lower = hostname.toLowerCase();
  return (
    Boolean(ALLOWED_PUSH_HOSTS[lower]) ||
    lower === 'notify.windows.com' ||
    lower.endsWith('.notify.windows.com')
  );
}

function base64UrlLength(value: string, expectedBytes: number): boolean {
  try {
    const buf = Buffer.from(value, 'base64url');
    return buf.length === expectedBytes;
  } catch {
    return false;
  }
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: NotificationAccessPolicy,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  async list(
    actor: NotificationActor,
    query: NotificationsQueryDto,
  ): Promise<NotificationsResponse> {
    const asOf = new Date().toISOString();
    const workspaceFilter =
      query.workspace && query.workspace !== 'all'
        ? query.workspace
        : undefined;
    if (workspaceFilter && !actor.workspaces.includes(workspaceFilter)) {
      throw new BadRequestException(
        'Workspace is not available for this account',
      );
    }

    const where: Prisma.NotificationWhereInput = {
      AND: [
        this.policy.visibleWhere(actor),
        ...(workspaceFilter ? [{ workspace: workspaceFilter }] : []),
        ...(query.companyIds?.length
          ? [{ event: { company: { publicId: { in: query.companyIds } } } }]
          : []),
        ...(query.jobIds?.length
          ? [{ event: { job: { publicId: { in: query.jobIds } } } }]
          : []),
        ...(query.types?.length
          ? [{ event: { type: { in: query.types } } }]
          : []),
        ...(query.readStatus === 'UNREAD' ? [{ readAt: null }] : []),
        ...(query.readStatus === 'READ' ? [{ readAt: { not: null } }] : []),
      ],
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        include: notificationInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    const visibleUnreadBase: Prisma.NotificationWhereInput = {
      AND: [this.policy.visibleWhere(actor), { readAt: null }],
    };

    const [unreadTotal, unreadCandidate, unreadRecruiter, unreadAdmin] =
      await Promise.all([
        this.prisma.notification.count({ where: visibleUnreadBase }),
        actor.workspaces.includes('candidate')
          ? this.prisma.notification.count({
              where: { AND: [visibleUnreadBase, { workspace: 'candidate' }] },
            })
          : 0,
        actor.workspaces.includes('recruiter')
          ? this.prisma.notification.count({
              where: { AND: [visibleUnreadBase, { workspace: 'recruiter' }] },
            })
          : 0,
        actor.workspaces.includes('admin')
          ? this.prisma.notification.count({
              where: { AND: [visibleUnreadBase, { workspace: 'admin' }] },
            })
          : 0,
      ]);

    const items: NotificationItem[] = await Promise.all(
      rows.map((row) => this.policy.project(row, actor)),
    );

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total ? Math.ceil(total / query.limit) : 0,
      },
      unreadTotal,
      unreadByWorkspace: {
        candidate: unreadCandidate,
        recruiter: unreadRecruiter,
        admin: unreadAdmin,
      },
      asOf,
    };
  }

  async read(
    userId: bigint,
    notificationId: string,
  ): Promise<{ readAt: string; targetPath: string }> {
    const { actor, row } = await this.policy.findVisible(
      userId,
      notificationId,
    );
    let readAt = row.readAt;
    if (!readAt) {
      readAt = new Date();
      await this.prisma.notification.update({
        where: { id: row.id },
        data: { readAt },
      });
      // Other tabs/devices refetch the unread state; already-read stays silent.
      await this.publishNotificationsChanged(userId);
    }
    const targetPath = await this.policy.targetPath(row, actor);
    return { readAt: readAt.toISOString(), targetPath };
  }

  private async publishNotificationsChanged(userId: bigint): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { publicId: true },
      });
      if (user) await this.realtime.userChanged(user.publicId, 'notifications');
    } catch {
      // Realtime is a best-effort hint; the write itself already succeeded.
    }
  }

  async readAll(
    actor: NotificationActor,
    input: NotificationsReadAllDto,
  ): Promise<{ updatedCount: number }> {
    const cutoff = new Date(input.before);
    if (Number.isNaN(cutoff.getTime()))
      throw new BadRequestException('before must be a valid ISO date');

    if (input.workspace && !actor.workspaces.includes(input.workspace)) {
      throw new BadRequestException(
        'Workspace is not available for this account',
      );
    }

    const where: Prisma.NotificationWhereInput = {
      AND: [
        this.policy.visibleWhere(actor),
        { readAt: null },
        { createdAt: { lte: cutoff } },
        ...(input.workspace ? [{ workspace: input.workspace }] : []),
        ...(input.companyIds?.length
          ? [{ event: { company: { publicId: { in: input.companyIds } } } }]
          : []),
        ...(input.jobIds?.length
          ? [{ event: { job: { publicId: { in: input.jobIds } } } }]
          : []),
        ...(input.types?.length
          ? [{ event: { type: { in: input.types } } }]
          : []),
      ],
    };

    const result = await this.prisma.notification.updateMany({
      where,
      data: { readAt: new Date() },
    });

    if (result.count > 0) await this.publishNotificationsChanged(actor.id);
    return { updatedCount: result.count };
  }

  async getPreferences(
    userId: bigint,
    actor: NotificationActor,
  ): Promise<NotificationPreferencesResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { notificationLocale: true },
    });
    const locale = (user?.notificationLocale ?? 'vi') as 'vi' | 'en';

    const rawConfig = resolveNotificationsConfig();
    const channels = {
      push: { enabled: rawConfig.push.enabled, reason: rawConfig.push.reason },
      email: {
        enabled: rawConfig.email.enabled,
        reason: rawConfig.email.reason,
      },
    };

    const prefs = await this.prisma.notificationPreference.findMany({
      where: { userId },
      include: {
        company: { select: { publicId: true } },
        job: { select: { publicId: true } },
      },
    });

    const getGlobal = (
      workspace: NotificationWorkspace,
    ): NotificationGlobalPreferences | null => {
      if (!actor.workspaces.includes(workspace)) return null;
      const row = prefs.find(
        (p) => p.workspace === workspace && p.scopeKey === 'GLOBAL',
      );
      return {
        pushEnabled: row?.pushEnabled ?? true,
        emailEnabled: row?.emailEnabled ?? true,
        operationsEnabled:
          workspace === 'admin' ? (row?.operationsEnabled ?? false) : false,
      };
    };

    const globals = {
      candidate: getGlobal('candidate'),
      recruiter: getGlobal('recruiter'),
      admin: getGlobal('admin'),
    };

    const overrides: NotificationPreferenceOverride[] = [];
    for (const p of prefs) {
      if (p.scopeKey === 'GLOBAL') continue;
      if (p.jobId && p.job) {
        overrides.push({
          workspace: p.workspace as NotificationWorkspace,
          jobId: p.job.publicId,
          pushEnabled: p.pushEnabled,
          emailEnabled: p.emailEnabled,
          follow: p.follow,
        });
      } else if (p.companyId && p.company) {
        overrides.push({
          workspace: p.workspace as NotificationWorkspace,
          companyId: p.company.publicId,
          pushEnabled: p.pushEnabled,
          emailEnabled: p.emailEnabled,
          follow: p.follow,
        });
      }
    }

    return { locale, globals, overrides, channels };
  }

  async updatePreferences(
    userId: bigint,
    actor: NotificationActor,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesResponse> {
    if (!actor.workspaces.includes(dto.workspace)) {
      throw new BadRequestException(
        'Workspace is not available for this account',
      );
    }

    let scopeKey = 'GLOBAL';
    let companyId: bigint | null = null;
    let jobId: bigint | null = null;

    if (dto.jobId) {
      const job = await this.prisma.job.findFirst({
        where: { publicId: dto.jobId },
        select: { id: true, company: { select: { id: true, publicId: true } } },
      });
      if (!job) throw new NotFoundException('Job not found');
      if (dto.companyId && dto.companyId !== job.company.publicId) {
        throw new BadRequestException(
          'Job does not belong to specified company',
        );
      }
      scopeKey = `JOB/${dto.jobId}`;
      jobId = job.id;
    } else if (dto.companyId) {
      const company = await this.prisma.company.findFirst({
        where: { publicId: dto.companyId },
        select: { id: true },
      });
      if (!company) throw new NotFoundException('Company not found');
      scopeKey = `COMPANY/${dto.companyId}`;
      companyId = company.id;
    }

    if (dto.follow !== undefined && dto.follow !== null) {
      if (dto.workspace !== 'recruiter' || scopeKey === 'GLOBAL') {
        throw new BadRequestException(
          'Follow is only valid for non-global recruiter scopes',
        );
      }
      if (!hasRoleAccess(actor.roles, 'ADMIN')) {
        throw new ForbiddenException(
          'Only system administrators can configure follow overrides',
        );
      }
      // Cannot set follow if user is an active company member
      if (companyId) {
        const member = await this.prisma.companyMembership.findFirst({
          where: { companyId, userId, status: 'ACTIVE' },
        });
        if (member) {
          throw new BadRequestException(
            'Active members already follow company notifications',
          );
        }
      }
    }

    if (dto.operationsEnabled !== undefined) {
      if (dto.workspace !== 'admin' || scopeKey !== 'GLOBAL') {
        throw new BadRequestException(
          'Operations alerts can only be configured for global admin',
        );
      }
      if (!hasRoleAccess(actor.roles, 'ADMIN')) {
        throw new ForbiddenException(
          'Operations alerts require administrator role',
        );
      }
    }

    await this.prisma.notificationPreference.upsert({
      where: {
        userId_workspace_scopeKey: {
          userId,
          workspace: dto.workspace,
          scopeKey,
        },
      },
      update: {
        pushEnabled: dto.pushEnabled,
        emailEnabled: dto.emailEnabled,
        follow: dto.follow,
        ...(dto.operationsEnabled !== undefined
          ? { operationsEnabled: dto.operationsEnabled }
          : {}),
      },
      create: {
        userId,
        workspace: dto.workspace,
        scopeKey,
        companyId,
        jobId,
        pushEnabled: dto.pushEnabled,
        emailEnabled: dto.emailEnabled,
        follow: dto.follow,
        operationsEnabled: dto.operationsEnabled ?? false,
      },
    });

    await this.auditService.record({
      actorUserId: userId,
      action: 'NOTIFICATION_PREFERENCE_UPDATED',
      entityType: 'NOTIFICATION_PREFERENCE',
      entityId: scopeKey,
      metadata: {
        workspace: dto.workspace,
        scopeKey,
        pushEnabled: dto.pushEnabled,
        emailEnabled: dto.emailEnabled,
        follow: dto.follow,
        operationsEnabled: dto.operationsEnabled,
      },
    });

    return this.getPreferences(userId, actor);
  }

  async updateLocale(
    userId: bigint,
    locale: 'vi' | 'en',
  ): Promise<{ locale: string }> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { notificationLocale: locale },
    });
    return { locale };
  }

  getPushConfig() {
    const config = resolveNotificationsConfig();
    return {
      enabled: config.push.enabled,
      publicKey: config.push.enabled ? config.push.vapidPublicKey : null,
    };
  }

  async bindPushSubscription(
    userId: bigint,
    sessionId: bigint,
    requestOrigin: string | undefined,
    dto: CreatePushSubscriptionDto,
  ) {
    const rawAllowed =
      this.configService.get<string[]>('cors.allowedOrigins') ?? [];
    const allowedOrigins = new Set(rawAllowed.map((o) => o.toLowerCase()));
    const normalizedOrigin = dto.origin.toLowerCase();
    if (!allowedOrigins.has(normalizedOrigin)) {
      throw new ForbiddenException('Origin is not allowed');
    }
    if (requestOrigin && requestOrigin.toLowerCase() !== normalizedOrigin) {
      throw new ForbiddenException('Origin mismatch');
    }

    let url: URL;
    try {
      url = new URL(dto.subscription.endpoint);
    } catch {
      throw new BadRequestException('Invalid push subscription endpoint');
    }

    if (url.protocol !== 'https:') {
      throw new BadRequestException('Push endpoint must use HTTPS');
    }
    if (url.port && url.port !== '443') {
      throw new BadRequestException('Push endpoint must use standard port 443');
    }
    if (url.username || url.password || url.hash) {
      throw new BadRequestException(
        'Push endpoint credentials and fragments are forbidden',
      );
    }
    if (!isAllowedPushHost(url.hostname)) {
      throw new BadRequestException('Push service host is not permitted');
    }
    if (!base64UrlLength(dto.subscription.keys.p256dh, 65)) {
      throw new BadRequestException(
        'p256dh key must decode to exactly 65 bytes',
      );
    }
    if (!base64UrlLength(dto.subscription.keys.auth, 16)) {
      throw new BadRequestException(
        'auth secret must decode to exactly 16 bytes',
      );
    }

    const endpointHash = createHash('sha256')
      .update(dto.subscription.endpoint)
      .digest('hex');
    const expiresAt = dto.subscription.expirationTime
      ? new Date(dto.subscription.expirationTime)
      : null;

    return this.prisma.$transaction(async (tx) => {
      const activeSession = await tx.authSession.findFirst({
        where: {
          id: sessionId,
          userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { status: 'ACTIVE', deletedAt: null },
        },
      });
      if (!activeSession)
        throw new ForbiddenException(
          'Active session required for push binding',
        );

      const existing = await tx.webPushSubscription.findUnique({
        where: { endpointHash },
      });

      if (existing) {
        if (existing.userId !== userId) {
          throw new ConflictException('PUSH_SUBSCRIPTION_ACCOUNT_MISMATCH');
        }
        const rotateBinding = existing.sessionId !== sessionId;
        const bindingId = rotateBinding ? randomUUID() : existing.bindingId;
        const updated = await tx.webPushSubscription.update({
          where: { id: existing.id },
          data: {
            bindingId,
            sessionId,
            origin: dto.origin,
            p256dh: dto.subscription.keys.p256dh,
            auth: dto.subscription.keys.auth,
            expiresAt,
            revokedAt: null,
            lastSeenAt: new Date(),
          },
          select: { publicId: true, bindingId: true, origin: true },
        });

        await this.auditService.record(
          {
            actorUserId: userId,
            action: 'PUSH_SUBSCRIPTION_REBOUND',
            entityType: 'WEB_PUSH_SUBSCRIPTION',
            entityId: updated.publicId,
            metadata: { bindingRotated: rotateBinding },
          },
          tx,
        );

        return {
          id: updated.publicId,
          bindingId: updated.bindingId,
          origin: updated.origin,
        };
      }

      const bindingId = randomUUID();
      const created = await tx.webPushSubscription.create({
        data: {
          bindingId,
          userId,
          sessionId,
          origin: dto.origin,
          endpoint: dto.subscription.endpoint,
          endpointHash,
          p256dh: dto.subscription.keys.p256dh,
          auth: dto.subscription.keys.auth,
          expiresAt,
          lastSeenAt: new Date(),
        },
        select: { publicId: true, bindingId: true, origin: true },
      });

      await this.auditService.record(
        {
          actorUserId: userId,
          action: 'PUSH_SUBSCRIPTION_CREATED',
          entityType: 'WEB_PUSH_SUBSCRIPTION',
          entityId: created.publicId,
        },
        tx,
      );

      return {
        id: created.publicId,
        bindingId: created.bindingId,
        origin: created.origin,
      };
    });
  }

  async getCurrentPushSubscription(
    userId: bigint,
    sessionId: bigint,
    endpointHash: string,
  ) {
    const sub = await this.prisma.webPushSubscription.findFirst({
      where: {
        userId,
        sessionId,
        endpointHash,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { publicId: true, bindingId: true, origin: true },
    });
    return {
      subscription: sub
        ? {
            id: sub.publicId,
            bindingId: sub.bindingId,
            origin: sub.origin,
            active: true as const,
          }
        : null,
    };
  }

  async revokePushSubscription(userId: bigint, subscriptionId: string) {
    const sub = await this.prisma.webPushSubscription.findFirst({
      where: { publicId: subscriptionId, userId },
      select: { id: true, publicId: true },
    });
    if (!sub) throw new NotFoundException('Subscription not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.webPushSubscription.update({
        where: { id: sub.id },
        data: { revokedAt: new Date() },
      });
      await tx.notificationDelivery.updateMany({
        where: { subscriptionId: sub.id, status: 'PENDING' },
        data: { status: 'SKIPPED' },
      });
      await this.auditService.record(
        {
          actorUserId: userId,
          action: 'PUSH_SUBSCRIPTION_REVOKED',
          entityType: 'WEB_PUSH_SUBSCRIPTION',
          entityId: sub.publicId,
        },
        tx,
      );
    });

    return { success: true };
  }
}
