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

  enqueueEvent(publicId: string): Promise<void> {
    return this.enqueue(NOTIFICATION_EVENT_JOB, publicId, 0);
  }

  enqueueDelivery(publicId: string, delayMs = 0): Promise<void> {
    return this.enqueue(NOTIFICATION_DELIVERY_JOB, publicId, delayMs);
  }

  /**
   * Fixed job IDs deduplicate concurrent enqueues. Waiting/active/delayed jobs
   * are reused; completed/failed history is replaced so a retained failure never
   * turns later reconciliation into a silent no-op.
   */
  private async enqueue(
    name: string,
    publicId: string,
    delayMs: number,
  ): Promise<void> {
    const jobId = `${name}__${publicId}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state !== 'completed' && state !== 'failed') return;
      await existing.remove();
    }
    await this.queue.add(
      name,
      { version: 1, id: publicId },
      {
        jobId,
        removeOnComplete: true,
        removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
        ...(delayMs > 0 ? { delay: delayMs } : {}),
      },
    );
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
