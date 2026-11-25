import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { MetricsModule } from '../../infrastructure/metrics/metrics.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { ResumeParsingCoreModule } from '../resume-parsing/resume-parsing.module';
import { AiRunRealtimeNotifier } from './ai-run-realtime.notifier';
import { AiRunRecoveryRepository } from './ai-run-recovery.repository';
import { AiRunRecoveryService } from './ai-run-recovery.service';

/** Safe for the API app: repository + realtime notifier (PrismaService is global). */
@Module({
  imports: [RealtimeCoreModule],
  providers: [AiRunRecoveryRepository, AiRunRealtimeNotifier],
  exports: [AiRunRecoveryRepository, AiRunRealtimeNotifier],
})
export class AiRunRecoveryRepositoryModule {}

/** Worker-only: the recovery service driven by the queue reconciler. */
@Module({
  imports: [
    AiRunRecoveryRepositoryModule,
    AiClientModule,
    MetricsModule,
    NotificationsCoreModule,
    ResumeParsingCoreModule,
    RealtimeCoreModule,
  ],
  providers: [AiRunRecoveryService],
  exports: [AiRunRecoveryService],
})
export class AiRunRecoveryCoreModule {}
