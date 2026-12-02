import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type {
  NotificationEventType,
  NotificationLocale,
  NotificationPushPayload,
  NotificationWorkspace,
} from '@hiresense/types';
import {
  Prisma,
  type WebPushSubscription,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { resolveNotificationsConfig } from '../../config/notifications.config';
import { EmailService } from '../../infrastructure/email/email.service';
import {
  NotificationAccessPolicy,
  notificationInclude,
  type NotificationActor,
} from './notification-access.policy';
import { NotificationQueueService } from './notification-queue.service';
import { renderNotificationEmail } from '../../infrastructure/email/email-renderer';
import { PushDeliveryError, WebPushProvider } from './web-push.provider';
import {
  type NotificationPreferenceRow,
  filterItemsByChannelPreference,
  resolveChannelPreference,
} from './notification-preference.policy';
import {
  NOTIFICATION_MAX_ATTEMPTS,
  notificationRetryBackoffMs,
} from './notification-retry.policy';

interface PlannedDelivery {
  recipientUserId: bigint;
  workspace: string;
  channel: 'EMAIL' | 'PUSH';
  subscriptionId?: bigint;
  deliveryKey: string;
  notificationId: bigint;
}

@Injectable()
export class NotificationDeliveryService {
  private readonly logger = new Logger(NotificationDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: NotificationAccessPolicy,
    private readonly emailService: EmailService,
    private readonly webPushProvider: WebPushProvider,
    private readonly queueService: NotificationQueueService,
    private readonly configService: ConfigService,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  async fanoutEvent(publicId: string): Promise<boolean> {
    const claimToken = randomUUID();
    const now = new Date();

    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint }>>(
        Prisma.sql`
          SELECT id
          FROM notification_events
          WHERE public_id = ${publicId} AND status = 'PENDING' AND next_attempt_at <= NOW()
          FOR UPDATE SKIP LOCKED
        `,
      );
      if (rows.length === 0) return null;
      return tx.notificationEvent.update({
        where: { id: rows[0]!.id },
        data: {
          status: 'PROCESSING',
          claimToken,
          heartbeatAt: now,
          attempts: { increment: 1 },
        },
        select: { id: true, attempts: true },
      });
    });

    if (!claimed) return false;
    await this.realtime.adminChanged('notification-operations');

    try {
      const createdDeliveries: Array<{ publicId: string; delayMs: number }> =
        [];

      const completed = await this.prisma.$transaction(async (tx) => {
        // Re-lock under the claim token: a stale owner must not fan out.
        const owned = await tx.$queryRaw<Array<{ id: bigint }>>(
          Prisma.sql`
            SELECT id
            FROM notification_events
            WHERE id = ${claimed.id} AND status = 'PROCESSING' AND claim_token = ${claimToken}::uuid
            FOR UPDATE
          `,
        );
        if (owned.length === 0) return false;

        const event = await tx.notificationEvent.findUnique({
          where: { id: claimed.id },
          include: {
            company: { select: { id: true, publicId: true, name: true } },
            job: { select: { id: true, publicId: true } },
            notifications: {
              include: {
                user: {
                  select: {
                    id: true,
                    publicId: true,
                    email: true,
                    notificationLocale: true,
                    status: true,
                  },
                },
              },
            },
          },
        });
        if (!event) return false;

        const config = resolveNotificationsConfig();

        const activeNotifications = event.notifications.filter(
          (notif) => notif.user.status === 'ACTIVE',
        );
        const userIds = [...new Set(activeNotifications.map((n) => n.userId))];
        const workspaces = [
          ...new Set(activeNotifications.map((n) => n.workspace)),
        ];
        // One query per event instead of one per recipient.
        const preferences = new Map<string, NotificationPreferenceRow[]>();
        const subscriptionsByUser = new Map<bigint, WebPushSubscription[]>();
        if (userIds.length > 0) {
          const rows = await tx.notificationPreference.findMany({
            where: { userId: { in: userIds }, workspace: { in: workspaces } },
          });
          for (const row of rows) {
            const key = `${row.userId}:${row.workspace}`;
            const list = preferences.get(key);
            if (list) list.push(row);
            else preferences.set(key, [row]);
          }
          if (config.push.enabled) {
            const subscriptions = await tx.webPushSubscription.findMany({
              where: {
                userId: { in: userIds },
                revokedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
            });
            for (const sub of subscriptions) {
              const list = subscriptionsByUser.get(sub.userId);
              if (list) list.push(sub);
              else subscriptionsByUser.set(sub.userId, [sub]);
            }
          }
        }
        const simpleDeliveries: PlannedDelivery[] = [];

        for (const notif of event.notifications) {
          if (notif.user.status !== 'ACTIVE') continue;
          const { pushEnabled, emailEnabled } = resolveChannelPreference(
            preferences.get(`${notif.userId}:${notif.workspace}`) ?? [],
            event,
          );

          // 1. Email Delivery
          const isEligibleEmail = this.isEligibleForEmail(
            event.type,
            notif.workspace as NotificationWorkspace,
            event.payload,
          );
          if (emailEnabled && config.email.enabled && isEligibleEmail) {
            simpleDeliveries.push({
              recipientUserId: notif.userId,
              workspace: notif.workspace,
              channel: 'EMAIL',
              deliveryKey: `email/${notif.publicId}`,
              notificationId: notif.id,
            });
          }

          // 2. Web Push Delivery
          if (pushEnabled && config.push.enabled) {
            // Self-action check: actor does not receive push for their own action
            if (event.actorUserId && event.actorUserId === notif.userId)
              continue;

            const subscriptions = subscriptionsByUser.get(notif.userId) ?? [];

            for (const sub of subscriptions) {
              if (
                event.type === 'APPLICATION_SUBMITTED' &&
                event.company &&
                event.job
              ) {
                // Batch new applications into 60s window
                const bucket = Math.floor(event.createdAt.getTime() / 60_000);
                const deliveryKey = `push/${sub.publicId}/applications/${event.company.publicId}/${event.job.publicId}/${bucket}`;
                const dueAt = new Date((bucket + 1) * 60_000);

                const existingDelivery =
                  await tx.notificationDelivery.findUnique({
                    where: { deliveryKey },
                  });

                if (existingDelivery) {
                  if (
                    existingDelivery.status === 'PENDING' &&
                    existingDelivery.availableAt > now
                  ) {
                    await tx.notificationDeliveryItem.upsert({
                      where: {
                        deliveryId_notificationId: {
                          deliveryId: existingDelivery.id,
                          notificationId: notif.id,
                        },
                      },
                      create: {
                        deliveryId: existingDelivery.id,
                        notificationId: notif.id,
                      },
                      update: {},
                    });
                  } else {
                    // Current bucket already due or claimed: create next bucket
                    const nextBucket = bucket + 1;
                    const nextKey = `push/${sub.publicId}/applications/${event.company.publicId}/${event.job.publicId}/${nextBucket}`;
                    const nextDueAt = new Date((nextBucket + 1) * 60_000);
                    const newDelivery = await tx.notificationDelivery.upsert({
                      where: { deliveryKey: nextKey },
                      create: {
                        recipientUserId: notif.userId,
                        workspace: notif.workspace,
                        channel: 'PUSH',
                        subscriptionId: sub.id,
                        deliveryKey: nextKey,
                        status: 'PENDING',
                        availableAt: nextDueAt,
                        items: { create: { notificationId: notif.id } },
                      },
                      update: {},
                      select: { id: true, publicId: true, availableAt: true },
                    });
                    await tx.notificationDeliveryItem.upsert({
                      where: {
                        deliveryId_notificationId: {
                          deliveryId: newDelivery.id,
                          notificationId: notif.id,
                        },
                      },
                      create: {
                        deliveryId: newDelivery.id,
                        notificationId: notif.id,
                      },
                      update: {},
                    });
                    createdDeliveries.push({
                      publicId: newDelivery.publicId,
                      delayMs: Math.max(0, nextDueAt.getTime() - Date.now()),
                    });
                  }
                } else {
                  const delivery = await tx.notificationDelivery.create({
                    data: {
                      recipientUserId: notif.userId,
                      workspace: notif.workspace,
                      channel: 'PUSH',
                      subscriptionId: sub.id,
                      deliveryKey,
                      status: 'PENDING',
                      availableAt: dueAt,
                      items: { create: { notificationId: notif.id } },
                    },
                    select: { id: true, publicId: true },
                  });
                  createdDeliveries.push({
                    publicId: delivery.publicId,
                    delayMs: Math.max(0, dueAt.getTime() - Date.now()),
                  });
                }
              } else {
                simpleDeliveries.push({
                  recipientUserId: notif.userId,
                  workspace: notif.workspace,
                  channel: 'PUSH',
                  subscriptionId: sub.id,
                  deliveryKey: `push/${sub.publicId}/${event.type}/${notif.publicId}`,
                  notificationId: notif.id,
                });
              }
            }
          }
        }

        createdDeliveries.push(
          ...(await this.createPlannedDeliveries(tx, simpleDeliveries, now)),
        );

        const finalized = await tx.notificationEvent.updateMany({
          where: { id: claimed.id, status: 'PROCESSING', claimToken },
          data: {
            status: 'SUCCEEDED',
            claimToken: null,
            heartbeatAt: null,
          },
        });
        if (finalized.count !== 1) {
          throw new Error('Event claim lost before completion');
        }
        return true;
      });

      if (!completed) return false;

      // The source transaction already holds the in-app rows; recipients are
      // hinted regardless of their email/push preferences.
      await this.realtime.notificationRecipientsChanged(claimed.id);
      await this.realtime.adminChanged('notification-operations');

      await this.queueService
        .enqueueDeliveries(createdDeliveries)
        .catch(() => undefined);

      return true;
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Event fanout failed';
      this.logger.error(`Event fanout failed for ${publicId}: ${message}`);
      try {
        await this.recordFanoutFailure(
          claimed.id,
          claimToken,
          claimed.attempts,
        );
      } catch (recordError: unknown) {
        const recordMessage =
          recordError instanceof Error ? recordError.message : 'unknown error';
        this.logger.error(
          `Could not record fanout failure for ${publicId}: ${recordMessage}`,
        );
      }
      throw error;
    }
  }

  /**
   * Immediate (non-bucketed) deliveries in three statements regardless of
   * recipient count. Runs under the event row lock, so the existence check
   * cannot race another fanout of the same event; skipDuplicates still makes a
   * re-run idempotent. Only newly inserted deliveries are returned for enqueue.
   */
  private async createPlannedDeliveries(
    tx: Prisma.TransactionClient,
    planned: PlannedDelivery[],
    now: Date,
  ): Promise<Array<{ publicId: string; delayMs: number }>> {
    if (planned.length === 0) return [];
    const existing = await tx.notificationDelivery.findMany({
      where: { deliveryKey: { in: planned.map((p) => p.deliveryKey) } },
      select: { deliveryKey: true },
    });
    const existingKeys = new Set(existing.map((row) => row.deliveryKey));
    const fresh = planned.filter((p) => !existingKeys.has(p.deliveryKey));
    if (fresh.length === 0) return [];

    await tx.notificationDelivery.createMany({
      data: fresh.map(({ notificationId: _notificationId, ...delivery }) => ({
        ...delivery,
        status: 'PENDING',
        availableAt: now,
      })),
      skipDuplicates: true,
    });
    const created = await tx.notificationDelivery.findMany({
      where: { deliveryKey: { in: fresh.map((p) => p.deliveryKey) } },
      select: { id: true, publicId: true, deliveryKey: true },
    });
    const byKey = new Map(created.map((row) => [row.deliveryKey, row]));
    await tx.notificationDeliveryItem.createMany({
      data: fresh.flatMap((p) => {
        const delivery = byKey.get(p.deliveryKey);
        return delivery
          ? [{ deliveryId: delivery.id, notificationId: p.notificationId }]
          : [];
      }),
      skipDuplicates: true,
    });
    return created.map((row) => ({ publicId: row.publicId, delayMs: 0 }));
  }

  /** Token-fenced: a recovered owner's final state is never overwritten. */
  private async recordFanoutFailure(
    eventId: bigint,
    claimToken: string,
    attempts: number,
  ): Promise<void> {
    const exhausted = attempts >= NOTIFICATION_MAX_ATTEMPTS;
    const result = await this.prisma.notificationEvent.updateMany({
      where: { id: eventId, status: 'PROCESSING', claimToken },
      data: exhausted
        ? {
            status: 'FAILED',
            claimToken: null,
            heartbeatAt: null,
            lastErrorCode: 'FANOUT_RETRIES_EXHAUSTED',
          }
        : {
            status: 'PENDING',
            claimToken: null,
            heartbeatAt: null,
            nextAttemptAt: new Date(
              Date.now() + notificationRetryBackoffMs(attempts),
            ),
            lastErrorCode: 'FANOUT_FAILED',
          },
    });
    if (result.count > 0)
      await this.realtime.adminChanged('notification-operations');
  }

  /**
   * Fresh, recipient-authorized rows for the delivery's linked notifications.
   * Deliveries have no per-item status, so absent rows simply do not survive.
   */
  private loadVisibleNotifications(
    actor: NotificationActor,
    items: ReadonlyArray<{ notificationId: bigint }>,
  ) {
    return this.prisma.notification.findMany({
      where: {
        AND: [
          this.policy.visibleWhere(actor),
          { id: { in: items.map((item) => item.notificationId) } },
        ],
      },
      include: notificationInclude,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async processDelivery(publicId: string): Promise<boolean> {
    const claimToken = randomUUID();
    const now = new Date();

    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: bigint; firstAttemptAt: Date | null }>
      >(
        Prisma.sql`
          SELECT id, first_attempt_at AS "firstAttemptAt"
          FROM notification_deliveries
          WHERE public_id = ${publicId} AND status = 'PENDING' AND available_at <= NOW()
          FOR UPDATE SKIP LOCKED
        `,
      );
      if (rows.length === 0) return null;
      const row = rows[0]!;
      return tx.notificationDelivery.update({
        where: { id: row.id },
        data: {
          status: 'PROCESSING',
          claimToken,
          heartbeatAt: now,
          attempts: { increment: 1 },
          firstAttemptAt: row.firstAttemptAt ?? now,
        },
        select: { id: true, attempts: true, firstAttemptAt: true },
      });
    });

    if (!claimed) return false;
    await this.realtime.adminChanged('notification-operations');

    // Start heartbeat
    const heartbeatTimer = setInterval(async () => {
      try {
        await this.prisma.notificationDelivery.updateMany({
          where: { id: claimed.id, claimToken },
          data: { heartbeatAt: new Date() },
        });
      } catch {
        // Heartbeat failure logged silently; claim will expire if process died
      }
    }, 30_000);

    try {
      const delivery = await this.prisma.notificationDelivery.findUnique({
        where: { id: claimed.id },
        include: {
          recipient: {
            select: {
              id: true,
              publicId: true,
              email: true,
              notificationLocale: true,
              status: true,
              deletedAt: true,
            },
          },
          subscription: true,
          items: { select: { notificationId: true } },
        },
      });

      if (
        !delivery ||
        delivery.recipient.status !== 'ACTIVE' ||
        delivery.recipient.deletedAt !== null
      ) {
        await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
        return true;
      }

      let actor: NotificationActor;
      try {
        actor = await this.policy.actor(delivery.recipientUserId);
      } catch (error: unknown) {
        if (!(error instanceof NotFoundException)) throw error;
        // Recipient was disabled or deleted after the first read.
        await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
        return true;
      }
      if (
        !actor.workspaces.includes(delivery.workspace as NotificationWorkspace)
      ) {
        await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
        return true;
      }

      // 1. PUSH CHANNEL
      if (delivery.channel === 'PUSH') {
        const sub = delivery.subscription;
        if (
          !sub ||
          sub.revokedAt !== null ||
          (sub.expiresAt && sub.expiresAt <= now)
        ) {
          await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
          return true;
        }

        // Live session check
        const activeSession = await this.prisma.authSession.findFirst({
          where: {
            id: sub.sessionId,
            userId: sub.userId,
            revokedAt: null,
            expiresAt: { gt: now },
          },
        });
        if (!activeSession) {
          await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
          return true;
        }

        // Re-authorize linked notifications at send time; drop read, stale or
        // no-longer-visible items from mixed batches.
        const visibleItems = await this.loadVisibleNotifications(
          actor,
          delivery.items,
        );
        const currentItems = visibleItems.filter(
          (notif) =>
            notif.readAt === null &&
            this.policy.externalSourceCurrent(notif, now),
        );
        // Preferences may have been turned off after fan-out; honour them now
        // and render count/target from the surviving items only.
        const validItems = await filterItemsByChannelPreference(
          this.prisma,
          delivery.recipientUserId,
          delivery.workspace,
          currentItems,
          'push',
        );

        if (validItems.length === 0) {
          await this.finalizeDelivery(
            claimed.id,
            claimToken,
            'SKIPPED',
            undefined,
            currentItems.length === 0
              ? 'NOTIFICATION_NOT_VISIBLE'
              : 'NOTIFICATION_PREFERENCE_DISABLED',
          );
          return true;
        }

        const firstItem = validItems[0]!;
        const projectItem = await this.policy.project(firstItem, actor);
        const targetPath = await this.policy.targetPath(firstItem, actor);
        const isBatch = validItems.length > 1;

        const payload: NotificationPushPayload = {
          bindingId: sub.bindingId,
          notificationId: isBatch ? undefined : firstItem.publicId,
          workspace: delivery.workspace as NotificationWorkspace,
          kind: isBatch ? 'BATCH' : 'SINGLE',
          title: 'HireSense',
          body: isBatch
            ? `${validItems.length} hồ sơ ứng tuyển mới`
            : projectItem.job?.title
              ? `${projectItem.job.title}: cập nhật mới`
              : 'Bạn có thông báo mới',
          targetPath,
          tag: `hiresense-${delivery.recipient.publicId}-${delivery.workspace}`,
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        };

        const result = await this.webPushProvider.send(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          payload,
          delivery.deliveryKey,
        );

        await this.finalizeDelivery(
          claimed.id,
          claimToken,
          'SUCCEEDED',
          result.providerMessageId,
        );
        return true;
      }

      // 2. EMAIL CHANNEL
      if (delivery.channel === 'EMAIL') {
        // Idempotency 23h limit check
        if (
          claimed.firstAttemptAt &&
          Date.now() - claimed.firstAttemptAt.getTime() > 23 * 3600_000
        ) {
          await this.finalizeDelivery(
            claimed.id,
            claimToken,
            'FAILED',
            undefined,
            'EMAIL_IDEMPOTENCY_WINDOW_EXPIRED',
          );
          return false;
        }

        const visibleItems = await this.loadVisibleNotifications(
          actor,
          delivery.items,
        );
        const currentItems = visibleItems.filter((item) =>
          this.policy.externalSourceCurrent(item, now),
        );
        const enabledItems = await filterItemsByChannelPreference(
          this.prisma,
          delivery.recipientUserId,
          delivery.workspace,
          currentItems,
          'email',
        );
        const firstItem = enabledItems[0];
        if (!firstItem) {
          await this.finalizeDelivery(
            claimed.id,
            claimToken,
            'SKIPPED',
            undefined,
            'NOTIFICATION_NOT_VISIBLE',
          );
          return true;
        }

        const projectItem = await this.policy.project(firstItem, actor);
        const targetPath = await this.policy.targetPath(firstItem, actor);
        const publicBaseUrl =
          this.configService.getOrThrow<string>('email.publicWebUrl');

        const payloadObj =
          typeof firstItem.event.payload === 'object' &&
          firstItem.event.payload !== null
            ? firstItem.event.payload
            : {};
        const stageCode =
          'stageCode' in payloadObj && typeof payloadObj.stageCode === 'string'
            ? payloadObj.stageCode
            : null;
        const rejectionReason =
          'rejectionReason' in payloadObj &&
          typeof payloadObj.rejectionReason === 'string'
            ? payloadObj.rejectionReason
            : null;
        const errorCode =
          'errorCode' in payloadObj && typeof payloadObj.errorCode === 'string'
            ? payloadObj.errorCode
            : null;

        const interview = firstItem.event.interview;
        const rendered = await renderNotificationEmail({
          locale: (delivery.recipient.notificationLocale ??
            'vi') as NotificationLocale,
          type: firstItem.event.type as NotificationEventType,
          jobTitle: projectItem.job?.title,
          companyName: projectItem.company?.name,
          stageCode,
          rejectionReason,
          errorCode,
          interview: interview
            ? {
                startsAt: interview.startsAt,
                endsAt: interview.endsAt,
                timezone: interview.timezone,
              }
            : null,
          targetPath,
          baseUrl: publicBaseUrl,
        });

        // Re-check right before the provider call: rendering awaited above.
        const stillEnabled = await filterItemsByChannelPreference(
          this.prisma,
          delivery.recipientUserId,
          delivery.workspace,
          [firstItem],
          'email',
        );
        if (stillEnabled.length === 0) {
          await this.finalizeDelivery(
            claimed.id,
            claimToken,
            'SKIPPED',
            undefined,
            'NOTIFICATION_PREFERENCE_DISABLED',
          );
          return true;
        }

        const result = await this.emailService.send({
          to: delivery.recipient.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: delivery.deliveryKey,
        });

        await this.finalizeDelivery(
          claimed.id,
          claimToken,
          'SUCCEEDED',
          result.providerMessageId,
        );
        return true;
      }

      await this.finalizeDelivery(claimed.id, claimToken, 'SKIPPED');
      return true;
    } catch (error: unknown) {
      return this.handleDeliveryError(
        claimed.id,
        claimToken,
        claimed.attempts,
        error,
      );
    } finally {
      clearInterval(heartbeatTimer);
    }
  }

  private async finalizeDelivery(
    deliveryId: bigint,
    claimToken: string,
    status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED',
    providerMessageId?: string,
    errorCode?: string,
  ): Promise<void> {
    const now = new Date();
    const result = await this.prisma.notificationDelivery.updateMany({
      where: { id: deliveryId, claimToken },
      data: {
        status,
        claimToken: null,
        heartbeatAt: null,
        providerMessageId: providerMessageId ?? null,
        providerAcceptedAt: status === 'SUCCEEDED' ? now : null,
        lastErrorCode: errorCode ?? null,
      },
    });
    if (result.count > 0)
      await this.realtime.adminChanged('notification-operations');
  }

  private async handleDeliveryError(
    deliveryId: bigint,
    claimToken: string,
    attempts: number,
    error: unknown,
  ): Promise<boolean> {
    if (
      error instanceof PushDeliveryError &&
      error.code === 'PUSH_DESTINATION_INVALID'
    ) {
      // Permanent: never retried, and the endpoint is not logged.
      await this.finalizeDelivery(
        deliveryId,
        claimToken,
        'SKIPPED',
        undefined,
        'PUSH_DESTINATION_INVALID',
      );
      return true;
    }
    const isPushExpired =
      error instanceof PushDeliveryError &&
      error.code === 'PUSH_SUBSCRIPTION_EXPIRED';
    if (isPushExpired) {
      const delivery = await this.prisma.notificationDelivery.findUnique({
        where: { id: deliveryId },
        select: { subscriptionId: true },
      });
      if (delivery?.subscriptionId) {
        await this.prisma.webPushSubscription.update({
          where: { id: delivery.subscriptionId },
          data: { revokedAt: new Date() },
        });
      }
      await this.finalizeDelivery(deliveryId, claimToken, 'SKIPPED');
      return true;
    }

    const retryable =
      error &&
      typeof error === 'object' &&
      'retryable' in error &&
      Boolean(error.retryable);
    const retryAfterMs =
      error &&
      typeof error === 'object' &&
      'retryAfterMs' in error &&
      typeof error.retryAfterMs === 'number'
        ? error.retryAfterMs
        : undefined;
    const errorCode =
      error &&
      typeof error === 'object' &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : 'DELIVERY_FAILED';

    if (retryable && attempts < NOTIFICATION_MAX_ATTEMPTS) {
      const backoffMs = notificationRetryBackoffMs(attempts);
      const availableAt = new Date(
        Date.now() + Math.max(backoffMs, retryAfterMs ?? 0),
      );
      const retried = await this.prisma.notificationDelivery.updateMany({
        where: { id: deliveryId, claimToken },
        data: {
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          availableAt,
          lastErrorCode: errorCode,
        },
      });
      if (retried.count > 0)
        await this.realtime.adminChanged('notification-operations');
      return false;
    }

    await this.finalizeDelivery(
      deliveryId,
      claimToken,
      'FAILED',
      undefined,
      retryable ? 'DELIVERY_RETRIES_EXHAUSTED' : errorCode,
    );
    return false;
  }

  private isEligibleForEmail(
    type: string,
    workspace: NotificationWorkspace,
    payload: unknown,
  ): boolean {
    if (workspace === 'candidate') {
      if (type === 'APPLICATION_SUBMITTED' || type === 'APPLICATION_WITHDRAWN')
        return true;
      if (type === 'APPLICATION_STAGE_CHANGED') {
        const stageCode =
          payload &&
          typeof payload === 'object' &&
          'stageCode' in payload &&
          typeof payload.stageCode === 'string'
            ? payload.stageCode
            : '';
        return (
          stageCode === 'OFFER' ||
          stageCode === 'HIRED' ||
          stageCode === 'REJECTED'
        );
      }
      if (
        type === 'INTERVIEW_CREATED' ||
        type === 'INTERVIEW_RESCHEDULED' ||
        type === 'INTERVIEW_CANCELLED'
      )
        return true;
    }
    if (workspace === 'admin') {
      return type === 'PROCESSING_FAILED';
    }
    return false;
  }
}
