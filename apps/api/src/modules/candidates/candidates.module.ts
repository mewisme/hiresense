import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { JobsCoreModule } from '../jobs/jobs.module';

import { CandidateSavedJobsController } from './candidate-saved-jobs.controller';
import { CandidatesController } from './candidates.controller';
import { CandidatesService } from './candidates.service';
import { CandidateProfilesRepository } from './repositories/candidate-profiles.repository';
import { SavedJobsRepository } from './repositories/saved-jobs.repository';
import { SavedJobsService } from './saved-jobs.service';

@Module({
  imports: [JobsCoreModule],
  providers: [
    CandidateProfilesRepository,
    SavedJobsRepository,
    CandidatesService,
    SavedJobsService,
  ],
  exports: [CandidatesService, SavedJobsService],
})
export class CandidatesCoreModule {}

@Module({
  imports: [CandidatesCoreModule, AuthModule],
  controllers: [CandidatesController, CandidateSavedJobsController],
  exports: [CandidatesCoreModule],
})
export class CandidatesModule {}
