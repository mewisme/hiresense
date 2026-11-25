import { Module } from '@nestjs/common';
import { AiClientModule } from '../../infrastructure/ai/ai-client.module';
import { RealtimeCoreModule } from '../../infrastructure/realtime/realtime-core.module';
import { AuthModule } from '../auth/auth.module';
import { CompanyAccessModule } from '../companies/company-access.module';
import { SkillsCoreModule } from '../skills/skills.module';
import { LocationsCoreModule } from '../locations/locations.module';
import { NotificationsCoreModule } from '../notifications/notifications.module';
import { JobIntelligenceController } from './job-intelligence.controller';
import { JobIntelligenceExtractorService } from './job-intelligence-extractor.service';
import { JobIntelligenceService } from './job-intelligence.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { PublicDiscoveryController } from './public-discovery.controller';
import { PublicDiscoveryService } from './public-discovery.service';
import { PublicJobsController } from './public-jobs.controller';
import { PublicJobsService } from './public-jobs.service';
import { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import { JobVersionLocationsRepository } from './repositories/job-version-locations.repository';
import { JobVersionSkillsRepository } from './repositories/job-version-skills.repository';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';
import { PublicDiscoveryRepository } from './repositories/public-discovery.repository';

@Module({
  imports: [
    AiClientModule,
    SkillsCoreModule,
    LocationsCoreModule,
    CompanyAccessModule,
    NotificationsCoreModule,
    RealtimeCoreModule,
  ],
  providers: [
    JobsService,
    JobIntelligenceService,
    JobIntelligenceExtractorService,
    PublicJobsService,
    PublicDiscoveryService,
    JobsRepository,
    JobVersionsRepository,
    JobVersionLocationsRepository,
    JobVersionSkillsRepository,
    JobIntelligenceRunsRepository,
    PublicDiscoveryRepository,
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
    PublicDiscoveryService,
  ],
})
export class JobsCoreModule {}

@Module({
  imports: [JobsCoreModule, AuthModule],
  controllers: [
    JobsController,
    PublicJobsController,
    PublicDiscoveryController,
    JobIntelligenceController,
  ],
  exports: [JobsCoreModule],
})
export class JobsModule {}
