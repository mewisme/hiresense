import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { createQueueConnection } from '../../infrastructure/queue/queue.connection';

export const NOTIFICATIONS_QUEUE_NAME = 'notifications-v1';
export const NOTIFICATION_EVENT_JOB = 'notification-event-v1';
export const NOTIFICATION_DELIVERY_JOB = 'notification-delivery-v1';

export const NOTIFICATION_FAILED_JOB_RETENTION = {
  age: 604800,
  count: 5000,
} as const;

export interface NotificationJobPayload {
  version: 1;
  id: string; // publicId
}

@Injectable()
export class NotificationQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationQueueService.name);
  private readonly queue: Queue<NotificationJobPayload, void, string>;

  constructor(private readonly config: ConfigService) {
    const prefix = config.get<string>('queue.prefix') ?? 'hiresense';
    this.queue = new Queue(NOTIFICATIONS_QUEUE_NAME, {
      connection: createQueueConnection(config),
      prefix,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
      },
    });
  }

  enqueueEvents(publicIds: readonly string[]): Promise<void> {
    return this.enqueueMany(
      NOTIFICATION_EVENT_JOB,
      publicIds.map((publicId) => ({ publicId, delayMs: 0 })),
    );
  }

  enqueueDeliveries(
    deliveries: ReadonlyArray<{ publicId: string; delayMs: number }>,
  ): Promise<void> {
    return this.enqueueMany(NOTIFICATION_DELIVERY_JOB, deliveries);
  }

  /**
   * Fixed job IDs deduplicate concurrent enqueues: BullMQ ignores an add whose
   * ID still exists in any state, including retained failures. Waiting, active
   * and delayed jobs are therefore reused, while completed/failed history is
   * removed first so a retained failure never turns later reconciliation into a
   * silent no-op. Lookups run concurrently and new jobs are added in one
   * round trip instead of one lookup-then-add per job.
   */
  private async enqueueMany(
    name: string,
    items: ReadonlyArray<{ publicId: string; delayMs: number }>,
  ): Promise<void> {
    if (items.length === 0) return;
    const pending: Array<{ publicId: string; delayMs: number }> = [];
    // One job that cannot be prepared must not block the rest of the batch.
    const prepared = await Promise.allSettled(
      items.map(async (item) => {
        const existing = await this.queue.getJob(`${name}__${item.publicId}`);
        if (existing) {
          const state = await existing.getState();
          if (state !== 'completed' && state !== 'failed') return;
          await existing.remove();
        }
        pending.push(item);
      }),
    );
    if (pending.length > 0)
      await this.queue.addBulk(
        pending.map(({ publicId, delayMs }) => ({
          name,
          data: { version: 1 as const, id: publicId },
          opts: {
            jobId: `${name}__${publicId}`,
            removeOnComplete: true,
            removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
            ...(delayMs > 0 ? { delay: delayMs } : {}),
          },
        })),
      );
    const failed = prepared.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async checkHealth(): Promise<{ status: 'up' | 'down'; message?: string }> {
    try {
      const client = (await this.queue.client) as unknown as {
        ping: () => Promise<string>;
      };
      await client.ping();
      return { status: 'up' };
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Queue connection error';
      this.logger.warn(`Notifications queue health check failed: ${message}`);
      return { status: 'down', message };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
