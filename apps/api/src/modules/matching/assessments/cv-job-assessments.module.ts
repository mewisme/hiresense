import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../infrastructure/database/database.module';
import { QueueModule } from '../../../infrastructure/queue/queue.module';
import { RealtimeCoreModule } from '../../../infrastructure/realtime/realtime-core.module';
import { CandidateJobRecommendationRunsRepository } from '../../recommendations/candidate-job-recommendation-runs.repository';
import { RecommendationEngineModule } from '../../recommendations/recommendation-engine.module';
import { CvJobAssessmentRunsRepository } from './cv-job-assessment-runs.repository';
import { CvJobAssessmentService } from './cv-job-assessment.service';

/**
 * Durable CV-vs-JD pair assessment gateway. Deliberately imports neither the
 * applications nor the recommendations core modules (no DI cycle); the
 * historical checkpoint reader is the stateless recommendation repository.
 */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    RealtimeCoreModule,
    RecommendationEngineModule,
  ],
  providers: [
    CvJobAssessmentRunsRepository,
    CandidateJobRecommendationRunsRepository,
    CvJobAssessmentService,
  ],
  exports: [CvJobAssessmentRunsRepository, CvJobAssessmentService],
})
export class CvJobAssessmentsModule {}
