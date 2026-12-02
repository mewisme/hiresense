import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { EmbeddingModule } from '../../infrastructure/embeddings/embedding.module';
import { QueueModule } from '../../infrastructure/queue/queue.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { AuthModule } from '../auth/auth.module';
import { CandidatesCoreModule } from '../candidates/candidates.module';
import { CompaniesCoreModule } from '../companies/companies.module';
import { ResumeParsingCoreModule } from '../resume-parsing/resume-parsing.module';
import { ResumesCoreModule } from '../resumes/resumes.module';
import { CandidateJobRecommendationsController } from './candidate-job-recommendations.controller';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';
import { CandidateJobRecommendationRunsRepository } from './candidate-job-recommendation-runs.repository';
import { RecommendationEngineModule } from './recommendation-engine.module';
import { CvJobAssessmentsModule } from '../matching/assessments/cv-job-assessments.module';

@Module({
  imports: [
    AiClientModule,
    CandidatesCoreModule,
    CompaniesCoreModule,
    ResumeParsingCoreModule,
    ResumesCoreModule,
    RealtimeCoreModule,
    EmbeddingModule,
    QueueModule,
    RecommendationEngineModule,
    CvJobAssessmentsModule,
    NotificationsCoreModule,
  ],
  providers: [
    CandidateJobRecommendationRunsRepository,
    CandidateJobRecommendationsService,
  ],
  exports: [
    CandidateJobRecommendationRunsRepository,
    CandidateJobRecommendationsService,
  ],
})
export class RecommendationsCoreModule {}

@Module({
  imports: [RecommendationsCoreModule, AuthModule],
  controllers: [CandidateJobRecommendationsController],
  exports: [RecommendationsCoreModule],
})
export class RecommendationsModule {}
