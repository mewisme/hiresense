import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CandidateProfilesRepository } from '../candidates/repositories/candidate-profiles.repository';
import { JobsCoreModule } from '../jobs/jobs.module';
import { SkillsCoreModule } from '../skills/skills.module';
import { CandidateJobsController } from './candidate-jobs.controller';
import { JobPersonalizationRepository } from './job-personalization.repository';
import { JobPersonalizationService } from './job-personalization.service';
import { JobSearchSignalSweeperService } from './job-search-signal-sweeper.service';

@Module({
  imports: [AuthModule, JobsCoreModule, SkillsCoreModule],
  controllers: [CandidateJobsController],
  providers: [
    JobPersonalizationService,
    JobPersonalizationRepository,
    CandidateProfilesRepository,
  ],
})
export class JobPersonalizationModule {}

/** Worker-only: periodic expired-signal cleanup. */
@Module({
  providers: [JobSearchSignalSweeperService],
})
export class JobPersonalizationMaintenanceModule {}
