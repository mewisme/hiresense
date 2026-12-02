import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { AuthModule } from '../auth/auth.module';
import { CandidatesCoreModule } from '../candidates/candidates.module';
import { FilesModule } from '../files/files.module';
import { ResumeProfilesCoreModule } from '../resume-profiles/resume-profiles.module';
import { ResumesCoreModule } from '../resumes/resumes.module';
import { ResumeEducationsRepository } from './repositories/resume-educations.repository';
import { ResumeExperiencesRepository } from './repositories/resume-experiences.repository';
import { ResumeParseRunsRepository } from './repositories/resume-parse-runs.repository';
import { ResumeParsingSourceRepository } from './repositories/resume-parsing-source.repository';
import { ResumeSkillsRepository } from './repositories/resume-skills.repository';
import { ResumeDocumentProcessor } from './extraction/resume-document-processor.service';
import { ResumeSkillVerifier } from './extraction/resume-skill-verifier.service';
import { ResumeParsingController } from './resume-parsing.controller';
import { ResumeParsingService } from './resume-parsing.service';
import { SkillsCoreModule } from '../skills/skills.module';
import { ResumeSkillExtractionService } from './resume-skill-extraction.service';

@Module({
  imports: [
    CandidatesCoreModule,
    AiClientModule,
    FilesModule,
    ResumeProfilesCoreModule,
    ResumesCoreModule,
    SkillsCoreModule,
    RealtimeCoreModule,
    NotificationsCoreModule,
  ],
  providers: [
    ResumeParsingService,
    ResumeDocumentProcessor,
    ResumeSkillVerifier,
    ResumeSkillExtractionService,
    ResumeParsingSourceRepository,
    ResumeParseRunsRepository,
    ResumeSkillsRepository,
    ResumeExperiencesRepository,
    ResumeEducationsRepository,
  ],
  exports: [
    ResumeParsingService,
    ResumeSkillExtractionService,
    ResumeParseRunsRepository,
    ResumeSkillsRepository,
    ResumeExperiencesRepository,
    ResumeEducationsRepository,
  ],
})
export class ResumeParsingCoreModule {}

@Module({
  imports: [ResumeParsingCoreModule, AuthModule, CandidatesCoreModule],
  controllers: [ResumeParsingController],
  exports: [ResumeParsingCoreModule],
})
export class ResumeParsingModule {}
