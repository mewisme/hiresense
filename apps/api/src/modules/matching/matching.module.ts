import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { EmbeddingModule } from '../../infrastructure/embeddings/embedding.module';
import { ApplicationsModule } from '../applications/applications.module';
import { AuthModule } from '../auth/auth.module';
import { ResumeParsingModule } from '../resume-parsing/resume-parsing.module';
import { CandidateMatchingController } from './candidate-matching.controller';
import { MatchingController } from './matching.controller';
import { MatchingService } from './matching.service';
import { ApplicationMatchRunsRepository } from './repositories/application-match-runs.repository';
import { MatchingRepository } from './repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './services/application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './services/application-hybrid-matching.service';
import { ApplicationSkillMatchingService } from './services/application-skill-matching.service';
import { ApplicationSemanticSkillMatchingService } from './services/application-semantic-skill-matching.service';
import { BaselineEducationMatchingService } from './services/baseline-education-matching.service';
import { BaselineExperienceMatchingService } from './services/baseline-experience-matching.service';
import { BaselineOverallMatchingService } from './services/baseline-overall-matching.service';
import { BaselineSkillMatchingService } from './services/baseline-skill-matching.service';
import { JobSkillRequirementsService } from './services/job-skill-requirements.service';

@Module({
  imports: [
    AuthModule,
    ApplicationsModule,
    ResumeParsingModule,
    AiClientModule,
    EmbeddingModule,
  ],
  controllers: [MatchingController, CandidateMatchingController],
  providers: [
    MatchingService,
    MatchingRepository,
    ApplicationMatchRunsRepository,
    JobSkillRequirementsService,
    BaselineSkillMatchingService,
    BaselineExperienceMatchingService,
    BaselineEducationMatchingService,
    BaselineOverallMatchingService,
    ApplicationSkillMatchingService,
    ApplicationBaselineMatchingService,
    ApplicationHybridMatchingService,
    ApplicationSemanticSkillMatchingService,
  ],
  exports: [
    MatchingService,
    MatchingRepository,
    ApplicationMatchRunsRepository,
    JobSkillRequirementsService,
    BaselineSkillMatchingService,
    BaselineExperienceMatchingService,
    BaselineEducationMatchingService,
    BaselineOverallMatchingService,
    ApplicationSkillMatchingService,
    ApplicationBaselineMatchingService,
    ApplicationHybridMatchingService,
    ApplicationSemanticSkillMatchingService,
  ],
})
export class MatchingModule {}
