import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Worker } from 'bullmq';
import { createQueueConnection } from '../infrastructure/queue/queue.connection';
import { resolveNotificationsConfig } from '../config/notifications.config';
import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_EVENT_JOB,
  NOTIFICATIONS_QUEUE_NAME,
  type NotificationJobPayload,
} from '../modules/notifications/notification-queue.service';
import { NotificationDeliveryService } from '../modules/notifications/notification-delivery.service';

@Injectable()
export class NotificationProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationProcessor.name);
  private worker: Worker<NotificationJobPayload, void, string> | null = null;

  constructor(
    private readonly deliveryService: NotificationDeliveryService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const notificationsConfig = resolveNotificationsConfig();
    if (!notificationsConfig.enabled) {
      this.logger.log(
        'Notifications system disabled: worker processor not starting',
      );
      return;
    }

    const prefix = this.config.get<string>('queue.prefix') ?? 'hiresense';
    const concurrency = notificationsConfig.worker.concurrency;

    this.worker = new Worker(
      NOTIFICATIONS_QUEUE_NAME,
      async (job: Job<NotificationJobPayload, void, string>) => {
        if (job.name === NOTIFICATION_EVENT_JOB) {
          await this.deliveryService.fanoutEvent(job.data.id);
        } else if (job.name === NOTIFICATION_DELIVERY_JOB) {
          await this.deliveryService.processDelivery(job.data.id);
        }
      },
      {
        connection: createQueueConnection(this.config),
        prefix,
        concurrency,
        lockDuration: this.config.get<number>('queue.lockDurationMs') ?? 30_000,
        stalledInterval:
          this.config.get<number>('queue.stalledIntervalMs') ?? 30_000,
      },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.error(
        `Notification job ${job?.name ?? 'unknown'} (${job?.id}) failed: ${err.message}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
    }
  }
}
