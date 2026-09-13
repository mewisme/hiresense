import { Controller, Get, Param, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { PublicJobsQueryDto } from '../jobs/dto/public-jobs-query.dto';
import { toPublicJobResponse } from '../jobs/mappers/public-job-response.mapper';
import { PublicJobsService } from '../jobs/public-jobs.service';
import { PublicCompaniesQueryDto } from './dto/public-companies-query.dto';
import { PublicCompaniesService } from './public-companies.service';

@Controller('public/companies')
export class PublicCompaniesController {
  constructor(
    private readonly publicCompaniesService: PublicCompaniesService,
    private readonly publicJobsService: PublicJobsService,
  ) {}

  @Get()
  list(@Query() query: PublicCompaniesQueryDto) {
    return this.publicCompaniesService.list(query);
  }

  @Get(':companyId/jobs')
  async jobs(
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Query() query: PublicJobsQueryDto,
  ) {
    const result = await this.publicJobsService.list({ ...query, companyId });
    return {
      items: result.items.map((item) =>
        toPublicJobResponse(item.job, item.version),
      ),
      pagination: result.pagination,
    };
  }

  @Get(':companyId')
  detail(@Param('companyId', ParsePublicIdPipe) companyId: string) {
    return this.publicCompaniesService.detail(companyId);
  }
}
