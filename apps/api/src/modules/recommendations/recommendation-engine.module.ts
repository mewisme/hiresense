import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { EmbeddingModule } from '../../infrastructure/embeddings/embedding.module';
import { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import { RecommendationAssessmentService } from './recommendation-assessment.service';
import { RecommendationCorpusService } from './recommendation-corpus.service';
import { RecommendationRequirementVerifier } from './recommendation-requirement-verifier.service';

/** Shared by the worker and read-only offline evaluation. No queues, controllers or timers. */
@Module({
  imports: [DatabaseModule, AiClientModule, EmbeddingModule],
  providers: [
    JobVersionsRepository,
    RecommendationCorpusService,
    RecommendationRequirementVerifier,
    RecommendationAssessmentService,
  ],
  exports: [
    JobVersionsRepository,
    RecommendationCorpusService,
    RecommendationAssessmentService,
  ],
})
export class RecommendationEngineModule {}
