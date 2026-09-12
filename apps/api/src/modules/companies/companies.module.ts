import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { CompanyAccessService } from './company-access.service';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CompanyMembershipsRepository } from './repositories/company-memberships.repository';
import { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import { CompaniesRepository } from './repositories/companies.repository';
import { IndustriesRepository } from './repositories/industries.repository';

@Module({
  imports: [AuthModule],

  controllers: [CompaniesController],

  providers: [
    CompaniesService,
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
