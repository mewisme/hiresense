import { Module } from '@nestjs/common';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuthModule } from '../auth/auth.module';
import { CompanyAccessModule } from '../companies/company-access.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { CandidateApplicationActivityController } from './candidate-application-activity.controller';
import { CandidateInterviewCalendarController } from './candidate-interview-calendar.controller';
import { CandidateInterviewsController } from './candidate-interviews.controller';
import { InterviewsRepository } from './interviews.repository';
import { InterviewsService } from './interviews.service';
import { RecruiterInterviewCalendarController } from './recruiter-interview-calendar.controller';
import { RecruiterInterviewsController } from './recruiter-interviews.controller';
import { RecruiterApplicationActivityController } from './recruiter-application-activity.controller';

/** Persistence only, so the worker can read interviews without HTTP, auth or controllers. */
@Module({
  providers: [InterviewsRepository],
  exports: [InterviewsRepository],
})
export class InterviewsCoreModule {}

@Module({
  imports: [
    InterviewsCoreModule,
    AuthModule,
    CompanyAccessModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
  ],
  controllers: [
    RecruiterInterviewsController,
    RecruiterInterviewCalendarController,
    CandidateInterviewCalendarController,
    CandidateInterviewsController,
    RecruiterApplicationActivityController,
    CandidateApplicationActivityController,
  ],
  providers: [InterviewsService],
  exports: [InterviewsCoreModule],
})
export class InterviewsModule {}
