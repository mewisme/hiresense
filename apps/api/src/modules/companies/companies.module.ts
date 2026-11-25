import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { JobsCoreModule } from '../jobs/jobs.module';
import { FilesModule } from '../files/files.module';

import { CompanyAccessModule } from './company-access.module';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { PublicCompaniesController } from './public-companies.controller';
import { PublicCompaniesService } from './public-companies.service';
import { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import { IndustriesRepository } from './repositories/industries.repository';

@Module({
  imports: [JobsCoreModule, CompanyAccessModule, FilesModule],

  providers: [
    CompaniesService,
    PublicCompaniesService,
    CompanyIndustriesRepository,
    IndustriesRepository,
  ],

  exports: [
    CompaniesService,
    CompanyAccessModule,
    CompanyIndustriesRepository,
    IndustriesRepository,
    PublicCompaniesService,
  ],
})
export class CompaniesCoreModule {}

@Module({
  imports: [CompaniesCoreModule, AuthModule, JobsCoreModule],
  controllers: [CompaniesController, PublicCompaniesController],
  exports: [CompaniesCoreModule],
})
export class CompaniesModule {}
