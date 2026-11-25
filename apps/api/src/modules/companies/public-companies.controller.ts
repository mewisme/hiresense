import {
  Controller,
  Get,
  Headers,
  Param,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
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

  @Get(':companyId/logo')
  async logo(
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile | void> {
    const result = await this.publicCompaniesService.openLogo(companyId);
    const etag = `"${result.sha256}"`;
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (ifNoneMatch === etag) {
      result.stream.destroy();
      response.status(304);
      return;
    }
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(result.stream, {
      type: result.contentType,
      length: result.sizeBytes ? Number(result.sizeBytes) : undefined,
    });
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
