import { Module } from '@nestjs/common';
import { EmbeddingModule } from '../../infrastructure/embeddings/embedding.module';
import { AuthModule } from '../auth/auth.module';
import { CandidatesModule } from '../candidates/candidates.module';
import { CompaniesModule } from '../companies/companies.module';
import { JobsModule } from '../jobs/jobs.module';
import { MatchingModule } from '../matching/matching.module';
import { ResumeParsingModule } from '../resume-parsing/resume-parsing.module';
import { ResumesModule } from '../resumes/resumes.module';
import { CandidateJobRecommendationsController } from './candidate-job-recommendations.controller';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';

@Module({
  imports: [
    AuthModule,
    CandidatesModule,
    CompaniesModule,
    JobsModule,
    MatchingModule,
    ResumeParsingModule,
    ResumesModule,
    EmbeddingModule,
  ],
  controllers: [CandidateJobRecommendationsController],
  providers: [CandidateJobRecommendationsService],
})
export class RecommendationsModule {}
