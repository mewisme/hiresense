import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { resolveNotificationsConfig } from '../../config/notifications.config';
import { NotificationQueueService } from './notification-queue.service';
import {
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_RETRY_BASE_MS,
  NOTIFICATION_RETRY_MAX_MS,
} from './notification-retry.policy';

// Trusted numeric constants inlined as SQL literals so parameter typing is exact.
const MAX_ATTEMPTS = Prisma.raw(String(NOTIFICATION_MAX_ATTEMPTS));
const RETRY_BASE_MS = Prisma.raw(String(NOTIFICATION_RETRY_BASE_MS));
const RETRY_MAX_MS = Prisma.raw(String(NOTIFICATION_RETRY_MAX_MS));

@Injectable()
export class NotificationReconcilerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationReconcilerService.name);
  private timer: NodeJS.Timeout | null = null;
  private isReconciling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: NotificationQueueService,
    private readonly realtime: DomainRealtimePublisher,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const notificationsConfig = resolveNotificationsConfig();
    if (!notificationsConfig.enabled) {
      this.logger.log('Notifications system disabled: reconciler not starting');
      return;
    }

    const intervalMs = notificationsConfig.worker.reconcileIntervalMs;
    void this.reconcile();
    this.timer = setInterval(() => {
      void this.reconcile();
    }, intervalMs);
    this.timer.unref();
  }

  async reconcile(): Promise<void> {
    if (this.isReconciling) return;
    this.isReconciling = true;

    try {
      const now = new Date();
      const staleHeartbeatCutoff = new Date(now.getTime() - 120_000);

      // 1. Recover stale claims. The claimed attempt is already consumed, so a
      // crash cannot bypass the retry cap; conditions are re-evaluated on the
      // locked row so a recovered owner's final state is never overwritten.
      const [resetEvents, resetDeliveries] = await Promise.all([
        this.prisma.$executeRaw(Prisma.sql`
          UPDATE notification_events
          SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'FAILED' ELSE 'PENDING' END,
              next_attempt_at = CASE
                WHEN attempts >= ${MAX_ATTEMPTS} THEN next_attempt_at
                ELSE NOW() + LEAST(${RETRY_BASE_MS} * POWER(2, GREATEST(attempts - 1, 0)), ${RETRY_MAX_MS}) * INTERVAL '1 millisecond'
              END,
              last_error_code = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'FANOUT_RETRIES_EXHAUSTED' ELSE last_error_code END,
              claim_token = NULL,
              heartbeat_at = NULL
          WHERE status = 'PROCESSING' AND heartbeat_at <= ${staleHeartbeatCutoff}::timestamptz
        `),
        this.prisma.$executeRaw(Prisma.sql`
          UPDATE notification_deliveries
          SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'FAILED' ELSE 'PENDING' END,
              available_at = CASE
                WHEN attempts >= ${MAX_ATTEMPTS} THEN available_at
                ELSE NOW() + LEAST(${RETRY_BASE_MS} * POWER(2, GREATEST(attempts - 1, 0)), ${RETRY_MAX_MS}) * INTERVAL '1 millisecond'
              END,
              last_error_code = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'DELIVERY_RETRIES_EXHAUSTED' ELSE last_error_code END,
              claim_token = NULL,
              heartbeat_at = NULL,
              updated_at = NOW()
          WHERE status = 'PROCESSING' AND heartbeat_at <= ${staleHeartbeatCutoff}::timestamptz
        `),
      ]);
      // Stale claims were reset or exhausted: operations screens change.
      if (resetEvents + resetDeliveries > 0)
        await this.realtime.adminChanged('notification-operations');

      // 2. Enqueue due outbox events (up to 200)
      const dueEvents = await this.prisma.notificationEvent.findMany({
        where: {
          status: 'PENDING',
          nextAttemptAt: { lte: now },
        },
        select: { publicId: true },
        take: 200,
        orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      });

      for (const event of dueEvents) {
        await this.queue
          .enqueueEvent(event.publicId)
          .catch((error: unknown) => {
            this.logger.warn(
              `Failed to enqueue event ${event.publicId}: ${error instanceof Error ? error.message : error}`,
            );
          });
      }

      // 3. Enqueue due deliveries (up to 200)
      const dueDeliveries = await this.prisma.notificationDelivery.findMany({
        where: {
          status: 'PENDING',
          availableAt: { lte: now },
        },
        select: { publicId: true, availableAt: true },
        take: 200,
        orderBy: [{ availableAt: 'asc' }, { id: 'asc' }],
      });

      for (const delivery of dueDeliveries) {
        const delayMs = Math.max(
          0,
          delivery.availableAt.getTime() - Date.now(),
        );
        await this.queue
          .enqueueDelivery(delivery.publicId, delayMs)
          .catch((error: unknown) => {
            this.logger.warn(
              `Failed to enqueue delivery ${delivery.publicId}: ${error instanceof Error ? error.message : error}`,
            );
          });
      }
    } catch (error: unknown) {
      this.logger.error(
        `Notification reconcile failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.isReconciling = false;
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
