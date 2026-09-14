import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { LoggerModule } from 'nestjs-pino';
import { LOG_REDACTION_CENSOR, LOG_REDACTION_PATHS } from '../common/logging';
import { aiConfig } from '../config/ai.config';
import { appConfig } from '../config/app.config';
import { authConfig } from '../config/auth.config';
import { databaseConfig } from '../config/database.config';
import { emailConfig } from '../config/email.config';
import { queueConfig } from '../config/queue.config';
import {
  rateLimitConfig,
  resolveRateLimitTracker,
} from '../config/rate-limit.config';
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
        emailConfig,
        storageConfig,
        aiConfig,
        queueConfig,
        rateLimitConfig,
      ],
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'expensive',
            limit: config.getOrThrow<number>('rateLimit.expensive.limit'),
            ttl: config.getOrThrow<number>('rateLimit.expensive.ttlMs'),
          },
        ],
        storage: new ThrottlerStorageRedisService({
          host: config.getOrThrow<string>('queue.host'),
          port: config.getOrThrow<number>('queue.port'),
          username: config.get<string>('queue.username'),
          password: config.get<string>('queue.password'),
          db: config.getOrThrow<number>('queue.database'),
        }),
        getTracker: async (request) => resolveRateLimitTracker(request),
      }),
    }),
    ...(process.env.NODE_ENV === 'production'
      ? [
          LoggerModule.forRoot({
            pinoHttp: {
              autoLogging: false,
              level: process.env.LOG_LEVEL ?? 'info',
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
    ResumeParsingModule,
    JobsModule,
  ],
  providers: [AiJobProcessor, QueueReconcilerService, QueueMetricsService],
})
export class WorkerModule {}
