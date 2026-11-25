import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CandidatesCoreModule } from '../candidates/candidates.module';
import { FilesModule } from '../files/files.module';
import { ResumeVersionsRepository } from './repositories/resume-versions.repository';
import { ResumesRepository } from './repositories/resumes.repository';
import { ResumePreviewStreamController } from './resume-preview-stream.controller';
import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';

@Module({
  imports: [CandidatesCoreModule, FilesModule],
  providers: [ResumesRepository, ResumeVersionsRepository, ResumesService],
  exports: [ResumesService, ResumesRepository, ResumeVersionsRepository],
})
export class ResumesCoreModule {}

@Module({
  imports: [ResumesCoreModule, AuthModule, CandidatesCoreModule],
  controllers: [ResumesController, ResumePreviewStreamController],
  exports: [ResumesCoreModule],
})
export class ResumesModule {}
