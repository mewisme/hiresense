import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompaniesModule } from '../companies/companies.module';
import { CandidateInterviewsController } from './candidate-interviews.controller';
import { InterviewsRepository } from './interviews.repository';
import { InterviewsService } from './interviews.service';
import { RecruiterInterviewsController } from './recruiter-interviews.controller';

@Module({
  imports: [AuthModule, CompaniesModule],
  controllers: [RecruiterInterviewsController, CandidateInterviewsController],
  providers: [InterviewsService, InterviewsRepository],
})
export class InterviewsModule {}
