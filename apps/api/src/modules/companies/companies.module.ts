import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { JobsModule } from '../jobs/jobs.module';

import { CompanyAccessService } from './company-access.service';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { PublicCompaniesController } from './public-companies.controller';
import { PublicCompaniesService } from './public-companies.service';
import { CompanyMembershipsRepository } from './repositories/company-memberships.repository';
import { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import { CompaniesRepository } from './repositories/companies.repository';
import { IndustriesRepository } from './repositories/industries.repository';

@Module({
  imports: [AuthModule, JobsModule],

  controllers: [CompaniesController, PublicCompaniesController],

  providers: [
    CompaniesService,
    PublicCompaniesService,
    CompanyAccessService,
    CompaniesRepository,
    CompanyMembershipsRepository,
    CompanyIndustriesRepository,
    IndustriesRepository,
  ],

  exports: [
    CompaniesService,
    CompanyAccessService,
    CompaniesRepository,
    CompanyMembershipsRepository,
    CompanyIndustriesRepository,
    IndustriesRepository,
  ],
})
export class CompaniesModule {}
