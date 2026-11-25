import { Module } from '@nestjs/common';
import { CompanyAccessService } from './company-access.service';
import { CompaniesRepository } from './repositories/companies.repository';
import { CompanyMembershipsRepository } from './repositories/company-memberships.repository';

@Module({
  providers: [
    CompanyAccessService,
    CompaniesRepository,
    CompanyMembershipsRepository,
  ],
  exports: [
    CompanyAccessService,
    CompaniesRepository,
    CompanyMembershipsRepository,
  ],
})
export class CompanyAccessModule {}
