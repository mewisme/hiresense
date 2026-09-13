import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import {
  LOG_REDACTION_CENSOR,
  LOG_REDACTION_PATHS,
  serializeHttpRequest,
  serializeHttpResponse,
} from './common/logging';
import { resolveRequestId } from './common/request-context';
import { appConfig } from './config/app.config';
import { authConfig } from './config/auth.config';
import { databaseConfig } from './config/database.config';
import { storageConfig } from './config/storage.config';
import { aiConfig } from './config/ai.config';
import { queueConfig } from './config/queue.config';
import { AiClientModule } from './infrastructure/ai/ai-client.module';
import { DatabaseModule } from './infrastructure/database/database.module';
import { MetricsModule } from './infrastructure/metrics/metrics.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { AdminModule } from './modules/admin/admin.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CandidatesModule } from './modules/candidates/candidates.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { FilesModule } from './modules/files/files.module';
import { InterviewsModule } from './modules/interviews/interviews.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { MatchingModule } from './modules/matching/matching.module';
import { RecruitersModule } from './modules/recruiters/recruiters.module';
import { ResumesModule } from './modules/resumes/resumes.module';
import { SkillsModule } from './modules/skills/skills.module';
import { UsersModule } from './modules/users/users.module';
import { HealthController } from './health.controller';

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
          service: 'hiresense-api',
          environment: process.env.NODE_ENV ?? 'development',
        },
        genReqId: (request, response) => {
          const requestId = resolveRequestId(request.headers['x-request-id']);
          response.setHeader('x-request-id', requestId);
          return requestId;
        },
        serializers: { req: serializeHttpRequest, res: serializeHttpResponse },
        redact: {
          paths: [...LOG_REDACTION_PATHS],
          censor: LOG_REDACTION_CENSOR,
        },
      },
    }),
    DatabaseModule,
    StorageModule,
    AiClientModule,
    MetricsModule,
    QueueModule,

    AuthModule,
    UsersModule,
    CandidatesModule,
    RecruitersModule,
    CompaniesModule,
    SkillsModule,
    FilesModule,
    ResumesModule,
    JobsModule,
    ApplicationsModule,
    MatchingModule,
    InterviewsModule,
    AdminModule,
    AuditModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
