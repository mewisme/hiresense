import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { ResumeProfileCorrectionsRepository } from './repositories/resume-profile-corrections.repository';
import { ResumeParseProfilesRepository } from './repositories/resume-parse-profiles.repository';
import { ResumeProfileReaderService } from './resume-profile-reader.service';
import { ResumeProfileStorageService } from './resume-profile-storage.service';
import { ResumeProfileSweeperService } from './resume-profile-sweeper.service';

@Module({
  imports: [FilesModule],
  providers: [
    ResumeProfileStorageService,
    ResumeProfileReaderService,
    ResumeParseProfilesRepository,
    ResumeProfileCorrectionsRepository,
  ],
  exports: [
    ResumeProfileStorageService,
    ResumeProfileReaderService,
    ResumeParseProfilesRepository,
    ResumeProfileCorrectionsRepository,
  ],
})
export class ResumeProfilesCoreModule {}

/** Worker-only: periodic orphan cleanup. */
@Module({
  imports: [ResumeProfilesCoreModule, FilesModule],
  providers: [ResumeProfileSweeperService],
})
export class ResumeProfileSweeperModule {}
