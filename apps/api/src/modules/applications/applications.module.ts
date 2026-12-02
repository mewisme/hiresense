import { forwardRef, Module } from '@nestjs/common';
import { MetricsModule } from '../../infrastructure/metrics/metrics.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { CompanyAccessModule } from '../companies/company-access.module';
import { FilesModule } from '../files/files.module';
import { MatchingCoreModule } from '../matching/matching.module';
import { ResumeProfilesCoreModule } from '../resume-profiles/resume-profiles.module';
import { ResumeParsingCoreModule } from '../resume-parsing/resume-parsing.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { InterviewsCoreModule } from '../interviews/interviews.module';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';
import { RecruiterResumeAnalysisService } from './recruiter-resume-analysis.service';
import { CandidateApplicationsController } from './candidate-applications.controller';
import { RecruiterApplicationsController } from './recruiter-applications.controller';
import { ApplicationCandidatesRepository } from './repositories/application-candidates.repository';
import { ApplicationJobsRepository } from './repositories/application-jobs.repository';
import { ApplicationStageHistoryRepository } from './repositories/application-stage-history.repository';
import { ApplicationsRepository } from './repositories/applications.repository';
import { RecruitmentStagesRepository } from './repositories/recruitment-stages.repository';
import { ApplicationFilterOptionsService } from './application-filter-options.service';
import { ApplicationFilterOptionsRepository } from './repositories/application-filter-options.repository';
import {
  AdminApplicationFilterOptionsController,
  CandidateApplicationFilterOptionsController,
  RecruiterApplicationFilterOptionsController,
} from './application-filter-options.controller';
import { RecruiterApplicationInboxController } from './recruiter-application-inbox.controller';

@Module({
  imports: [
    FilesModule,
    AuditModule,
    ResumeProfilesCoreModule,
    InterviewsCoreModule,
    ResumeParsingCoreModule,
    MetricsModule,
    CompanyAccessModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
    forwardRef(() => MatchingCoreModule),
  ],
  providers: [
    ApplicationsService,
    RecruiterResumeAnalysisService,
    ApplicationsRepository,
    RecruitmentStagesRepository,
    ApplicationStageHistoryRepository,
    ApplicationCandidatesRepository,
    ApplicationJobsRepository,
    ApplicationFilterOptionsRepository,
    ApplicationFilterOptionsService,
  ],
  exports: [
    ApplicationsService,
    RecruiterResumeAnalysisService,
    ApplicationsRepository,
    RecruitmentStagesRepository,
    ApplicationCandidatesRepository,
    ApplicationStageHistoryRepository,
    ApplicationFilterOptionsService,
    ApplicationFilterOptionsRepository,
  ],
})
export class ApplicationsCoreModule {}

@Module({
  imports: [ApplicationsCoreModule, AuthModule],
  controllers: [
    ApplicationsController,
    AdminApplicationFilterOptionsController,
    CandidateApplicationFilterOptionsController,
    RecruiterApplicationFilterOptionsController,
    RecruiterApplicationInboxController,
    CandidateApplicationsController,
    RecruiterApplicationsController,
  ],
  exports: [ApplicationsCoreModule],
})
export class ApplicationsModule {}
