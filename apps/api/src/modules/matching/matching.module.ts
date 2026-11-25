import { forwardRef, Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { EmbeddingModule } from '../../infrastructure/embeddings/embedding.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { ApplicationsCoreModule } from '../applications/applications.module';
import { AuthModule } from '../auth/auth.module';
import { ResumeParsingCoreModule } from '../resume-parsing/resume-parsing.module';
import { CandidateMatchingController } from './candidate-matching.controller';
import { MatchingController } from './matching.controller';
import { MatchingService } from './matching.service';
import { ApplicationMatchRunsRepository } from './repositories/application-match-runs.repository';
import { MatchingRepository } from './repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './services/application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './services/application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './services/application-semantic-skill-matching.service';
import { BaselineEducationMatchingService } from './services/baseline-education-matching.service';
import { BaselineExperienceMatchingService } from './services/baseline-experience-matching.service';
import { BaselineOverallMatchingService } from './services/baseline-overall-matching.service';
import { BaselineSkillMatchingService } from './services/baseline-skill-matching.service';
import { SemanticEvidenceMatcherService } from './services/semantic-evidence-matcher.service';
import { JobSkillRequirementsService } from './services/job-skill-requirements.service';
import { ApplicationMatchingService } from './application-matching.service';
import { CompanyAccessModule } from '../companies/company-access.module';
import { CvJobAssessmentsModule } from './assessments/cv-job-assessments.module';
import { CvJobInsightsService } from './assessments/cv-job-insights.service';
import { CandidateJobFitController } from './candidate-job-fit.controller';

@Module({
  imports: [
    forwardRef(() => ApplicationsCoreModule),
    ResumeParsingCoreModule,
    AiClientModule,
    EmbeddingModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
    CvJobAssessmentsModule,
    CompanyAccessModule,
  ],
  providers: [
    MatchingService,
    MatchingRepository,
    ApplicationMatchRunsRepository,
    JobSkillRequirementsService,
    BaselineSkillMatchingService,
    BaselineExperienceMatchingService,
    BaselineEducationMatchingService,
    BaselineOverallMatchingService,
    ApplicationBaselineMatchingService,
    ApplicationHybridMatchingService,
    ApplicationSemanticSkillMatchingService,
    SemanticEvidenceMatcherService,
    ApplicationMatchingService,
    CvJobInsightsService,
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
    ApplicationBaselineMatchingService,
    ApplicationHybridMatchingService,
    ApplicationSemanticSkillMatchingService,
    ApplicationMatchingService,
    CvJobInsightsService,
    CvJobAssessmentsModule,
  ],
})
export class MatchingCoreModule {}

@Module({
  imports: [
    MatchingCoreModule,
    AuthModule,
    forwardRef(() => ApplicationsCoreModule),
  ],
  controllers: [
    MatchingController,
    CandidateMatchingController,
    CandidateJobFitController,
  ],
  exports: [MatchingCoreModule],
})
export class MatchingModule {}
