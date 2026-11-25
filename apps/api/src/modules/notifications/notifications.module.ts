import { Module } from '@nestjs/common';
import { EmailModule } from '../../infrastructure/email/email.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationPublisher } from './notification.publisher';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { WebPushProvider } from './web-push.provider';
import { NotificationQueueService } from './notification-queue.service';
import { NotificationDeliveryService } from './notification-delivery.service';

@Module({
  imports: [AuditModule, EmailModule, RealtimeCoreModule],
  providers: [
    NotificationPublisher,
    NotificationAccessPolicy,
    NotificationsService,
    WebPushProvider,
    NotificationQueueService,
    NotificationDeliveryService,
  ],
  exports: [
    NotificationPublisher,
    NotificationAccessPolicy,
    NotificationsService,
    WebPushProvider,
    NotificationQueueService,
    NotificationDeliveryService,
  ],
})
export class NotificationsCoreModule {}

@Module({
  imports: [NotificationsCoreModule, AuthModule],
  controllers: [NotificationsController],
  exports: [NotificationsCoreModule],
})
export class NotificationsModule {}
