import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompaniesModule } from '../companies/companies.module';
import { CandidateApplicationActivityController } from './candidate-application-activity.controller';
import { CandidateInterviewsController } from './candidate-interviews.controller';
import { InterviewsRepository } from './interviews.repository';
import { InterviewsService } from './interviews.service';
import { RecruiterInterviewsController } from './recruiter-interviews.controller';
import { RecruiterApplicationActivityController } from './recruiter-application-activity.controller';

@Module({
  imports: [AuthModule, CompaniesModule],
  controllers: [
    RecruiterInterviewsController,
    CandidateInterviewsController,
    RecruiterApplicationActivityController,
    CandidateApplicationActivityController,
  ],
  providers: [InterviewsService, InterviewsRepository],
})
export class InterviewsModule {}
