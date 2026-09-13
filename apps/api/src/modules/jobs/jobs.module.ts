import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { AuthModule } from '../auth/auth.module';
import { SkillsModule } from '../skills/skills.module';
import { JobIntelligenceController } from './job-intelligence.controller';
import { JobIntelligenceService } from './job-intelligence.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { PublicJobsController } from './public-jobs.controller';
import { PublicJobsService } from './public-jobs.service';
import { JobCompanyMembershipsRepository } from './repositories/job-company-memberships.repository';
import { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import { JobVersionLocationsRepository } from './repositories/job-version-locations.repository';
import { JobVersionSkillsRepository } from './repositories/job-version-skills.repository';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';

@Module({
  imports: [AuthModule, AiClientModule, SkillsModule],
  controllers: [
    JobsController,
    PublicJobsController,
    JobIntelligenceController,
  ],
  providers: [
    JobsService,
    JobIntelligenceService,
    PublicJobsService,
    JobsRepository,
    JobVersionsRepository,
    JobVersionLocationsRepository,
    JobVersionSkillsRepository,
    JobCompanyMembershipsRepository,
    JobIntelligenceRunsRepository,
  ],
  exports: [
    JobsService,
    JobIntelligenceService,
    PublicJobsService,
    JobsRepository,
    JobVersionsRepository,
    JobVersionLocationsRepository,
    JobVersionSkillsRepository,
    JobIntelligenceRunsRepository,
  ],
})
export class JobsModule {}
