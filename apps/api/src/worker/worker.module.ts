import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { LOG_REDACTION_CENSOR, LOG_REDACTION_PATHS } from '../common/logging';
import { aiConfig } from '../config/ai.config';
import { createDatabaseConfig } from '../config/database.config';
import { emailConfig } from '../config/email.config';
import { notificationsConfig } from '../config/notifications.config';
import { realtimeConfig } from '../config/realtime.config';
import { queueConfig } from '../config/queue.config';
import { storageConfig } from '../config/storage.config';
import { AiClientModule } from '../infrastructure/ai/ai-client.module';
import { DatabaseModule } from '../infrastructure/database/database.module';
import { MetricsModule } from '../infrastructure/metrics/metrics.module';
import { QueueModule } from '../infrastructure/queue/queue.module';
import { RealtimeCoreModule } from '../infrastructure/realtime/realtime-core.module';
import { EmailModule } from '../infrastructure/email/email.module';
import { FilesModule } from '../modules/files/files.module';
import { NotificationsCoreModule } from '../modules/notifications/notifications.module';
import { JobPersonalizationMaintenanceModule } from '../modules/job-personalization/job-personalization.module';
import { JobsCoreModule } from '../modules/jobs/jobs.module';
import { ResumeParsingCoreModule } from '../modules/resume-parsing/resume-parsing.module';
import { ResumeProfileSweeperModule } from '../modules/resume-profiles/resume-profiles.module';
import { MatchingCoreModule } from '../modules/matching/matching.module';
import { CvJobAssessmentsModule } from '../modules/matching/assessments/cv-job-assessments.module';
import { RecommendationsCoreModule } from '../modules/recommendations/recommendations.module';
import {
  AiRunRecoveryCoreModule,
  AiRunRecoveryRepositoryModule,
} from '../modules/ai-run-recovery/ai-run-recovery.module';
import { AiJobProcessor } from './ai-job.processor';
import { DataRetentionService } from './data-retention.service';
import { QueueMetricsService } from './queue-metrics.service';
import { QueueReconcilerService } from './queue-reconciler.service';
import { NotificationProcessor } from './notification.processor';
import { NotificationReconcilerService } from '../modules/notifications/notification-reconciler.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [
        () => createDatabaseConfig('worker'),
        emailConfig,
        notificationsConfig,
        storageConfig,
        aiConfig,
        queueConfig,
        realtimeConfig,
      ],
    }),
    ...(process.env.NODE_ENV === 'production'
      ? [
          LoggerModule.forRoot({
            pinoHttp: {
              autoLogging: false,
              level: process.env.WORKER_LOG_LEVEL ?? 'info',
              base: { service: 'hiresense-worker', environment: 'production' },
              redact: {
                paths: [...LOG_REDACTION_PATHS],
                censor: LOG_REDACTION_CENSOR,
              },
            },
          }),
        ]
      : []),
    DatabaseModule,
    AiClientModule,
    MetricsModule,
    QueueModule,
    EmailModule,
    NotificationsCoreModule,
    FilesModule,
    ResumeParsingCoreModule,
    ResumeProfileSweeperModule,
    JobPersonalizationMaintenanceModule,
    JobsCoreModule,
    MatchingCoreModule,
    CvJobAssessmentsModule,
    RecommendationsCoreModule,
    AiRunRecoveryCoreModule,
    AiRunRecoveryRepositoryModule,
    RealtimeCoreModule,
  ],
  providers: [
    AiJobProcessor,
    QueueReconcilerService,
    QueueMetricsService,
    NotificationProcessor,
    NotificationReconcilerService,
    DataRetentionService,
  ],
})
export class WorkerModule {}
