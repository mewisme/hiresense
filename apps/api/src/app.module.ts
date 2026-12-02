import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { LoggerModule } from 'nestjs-pino';
import {
  LOG_REDACTION_CENSOR,
  LOG_REDACTION_PATHS,
  serializeHttpRequest,
  serializeHttpResponse,
} from './common/logging';
import { resolveRequestId } from './common/request-context';
import { isPublicBrowseRoute } from './common/decorators/rate-limit-public-browse.decorator';
import { BrowserOriginGuard } from './common/guards/browser-origin.guard';
import { createRedisConnectionOptions } from './infrastructure/queue/queue.connection';
import { appConfig } from './config/app.config';
import { authConfig } from './config/auth.config';
import { corsConfig } from './config/cors.config';
import { databaseConfig } from './config/database.config';
import { emailConfig } from './config/email.config';
import { notificationsConfig } from './config/notifications.config';
import { storageConfig } from './config/storage.config';
import { aiConfig } from './config/ai.config';
import { realtimeConfig } from './config/realtime.config';
import { queueConfig } from './config/queue.config';
import {
  rateLimitConfig,
  resolveRateLimitTracker,
} from './config/rate-limit.config';
import { AiClientModule } from './infrastructure/ai/ai-client.module';
import { DatabaseModule } from './infrastructure/database/database.module';
import { EmailModule } from './infrastructure/email/email.module';
import { MetricsModule } from './infrastructure/metrics/metrics.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { RealtimeGatewayModule } from './infrastructure/realtime/realtime-gateway.module';
import { AccountModule } from './modules/account/account.module';
import { AdminModule } from './modules/admin/admin.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuthModule } from './modules/auth/auth.module';
import { CandidatesModule } from './modules/candidates/candidates.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { FilesModule } from './modules/files/files.module';
import { InterviewsModule } from './modules/interviews/interviews.module';
import { JobPersonalizationModule } from './modules/job-personalization/job-personalization.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { LocationsModule } from './modules/locations/locations.module';
import { MatchingModule } from './modules/matching/matching.module';
import { RecruitersModule } from './modules/recruiters/recruiters.module';
import { RecommendationsModule } from './modules/recommendations/recommendations.module';
import { ResumesModule } from './modules/resumes/resumes.module';
import { ResumeParsingModule } from './modules/resume-parsing/resume-parsing.module';
import { SkillsModule } from './modules/skills/skills.module';
import { UsersModule } from './modules/users/users.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [
        appConfig,
        authConfig,
        corsConfig,
        databaseConfig,
        emailConfig,
        notificationsConfig,
        storageConfig,
        aiConfig,
        queueConfig,
        realtimeConfig,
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
            skipIf: isPublicBrowseRoute,
          },
          {
            name: 'public',
            limit: config.getOrThrow<number>('rateLimit.public.limit'),
            ttl: config.getOrThrow<number>('rateLimit.public.ttlMs'),
            skipIf: (context) => !isPublicBrowseRoute(context),
          },
        ],
        storage: new ThrottlerStorageRedisService(
          createRedisConnectionOptions(config),
        ),
        getTracker: async (request) => resolveRateLimitTracker(request),
      }),
    }),
    ...(process.env.NODE_ENV === 'production'
      ? [
          LoggerModule.forRoot({
            pinoHttp: {
              autoLogging: false,
              level: process.env.API_LOG_LEVEL ?? 'info',
              base: { service: 'hiresense-api', environment: 'production' },
              genReqId: (request, response) => {
                const requestId = resolveRequestId(
                  request.headers['x-request-id'],
                );
                response.setHeader('x-request-id', requestId);
                return requestId;
              },
              serializers: {
                req: serializeHttpRequest,
                res: serializeHttpResponse,
              },
              redact: {
                paths: [...LOG_REDACTION_PATHS],
                censor: LOG_REDACTION_CENSOR,
              },
            },
          }),
        ]
      : []),
    DatabaseModule,
    EmailModule,
    StorageModule,
    AiClientModule,
    MetricsModule,
    QueueModule,
    RealtimeGatewayModule,

    AccountModule,
    AuthModule,
    UsersModule,
    CandidatesModule,
    RecruitersModule,
    CompaniesModule,
    SkillsModule,
    LocationsModule,
    FilesModule,
    ResumesModule,
    ResumeParsingModule,
    JobsModule,
    ApplicationsModule,
    MatchingModule,
    JobPersonalizationModule,
    RecommendationsModule,
    InterviewsModule,
    AnalyticsModule,
    AdminModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: BrowserOriginGuard,
    },
  ],
})
export class AppModule {}
