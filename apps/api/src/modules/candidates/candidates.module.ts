import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { JobsModule } from '../jobs/jobs.module';

import { CandidateSavedJobsController } from './candidate-saved-jobs.controller';
import { CandidatesController } from './candidates.controller';
import { CandidatesService } from './candidates.service';
import { CandidateProfilesRepository } from './repositories/candidate-profiles.repository';
import { SavedJobsRepository } from './repositories/saved-jobs.repository';
import { SavedJobsService } from './saved-jobs.service';

@Module({
  imports: [AuthModule, JobsModule],
  controllers: [CandidatesController, CandidateSavedJobsController],
  providers: [
    CandidateProfilesRepository,
    SavedJobsRepository,
    CandidatesService,
    SavedJobsService,
  ],
  exports: [CandidatesService],
})
export class CandidatesModule {}
