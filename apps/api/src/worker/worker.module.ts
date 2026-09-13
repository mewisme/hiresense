import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { LOG_REDACTION_CENSOR, LOG_REDACTION_PATHS } from '../common/logging';
import { aiConfig } from '../config/ai.config';
import { appConfig } from '../config/app.config';
import { authConfig } from '../config/auth.config';
import { databaseConfig } from '../config/database.config';
import { queueConfig } from '../config/queue.config';
import { storageConfig } from '../config/storage.config';
import { AiClientModule } from '../infrastructure/ai/ai-client.module';
import { DatabaseModule } from '../infrastructure/database/database.module';
import { MetricsModule } from '../infrastructure/metrics/metrics.module';
import { QueueModule } from '../infrastructure/queue/queue.module';
import { JobsModule } from '../modules/jobs/jobs.module';
import { ResumeParsingModule } from '../modules/resume-parsing/resume-parsing.module';
import { AiJobProcessor } from './ai-job.processor';
import { QueueMetricsService } from './queue-metrics.service';
import { QueueReconcilerService } from './queue-reconciler.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        appConfig,
        authConfig,
        databaseConfig,
        storageConfig,
        aiConfig,
        queueConfig,
      ],
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        autoLogging: false,
        level:
          process.env.LOG_LEVEL ??
          (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
        base: {
          service: 'hiresense-worker',
          environment: process.env.NODE_ENV ?? 'development',
        },
        redact: {
          paths: [...LOG_REDACTION_PATHS],
          censor: LOG_REDACTION_CENSOR,
        },
      },
    }),
    DatabaseModule,
    AiClientModule,
    MetricsModule,
    QueueModule,
    ResumeParsingModule,
    JobsModule,
  ],
  providers: [AiJobProcessor, QueueReconcilerService, QueueMetricsService],
})
export class WorkerModule {}
