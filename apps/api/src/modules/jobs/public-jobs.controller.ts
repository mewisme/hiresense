import { Controller, Get, Param, Query } from '@nestjs/common';
import { RateLimitPublicBrowse } from '../../common/decorators/rate-limit-public-browse.decorator';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { PublicJobsQueryDto } from './dto/public-jobs-query.dto';
import { toPublicJobResponse } from './mappers/public-job-response.mapper';
import { PublicJobsService } from './public-jobs.service';

@Controller('jobs')
export class PublicJobsController {
  constructor(private readonly publicJobsService: PublicJobsService) {}

  @Get()
  @RateLimitPublicBrowse()
  async list(@Query() query: PublicJobsQueryDto) {
    const result = await this.publicJobsService.list(query);

    return {
      items: result.items.map((item) =>
        toPublicJobResponse(item.job, item.version),
      ),
      pagination: result.pagination,
    };
  }

  @Get(':jobId')
  async detail(@Param('jobId', ParsePublicIdPipe) jobId: string) {
    const result = await this.publicJobsService.getDetail(jobId);
    return toPublicJobResponse(result.job, result.version);
  }

  @Get(':jobId/related')
  async related(@Param('jobId', ParsePublicIdPipe) jobId: string) {
    const items = await this.publicJobsService.getRelated(jobId);
    return {
      items: items.map((item) => toPublicJobResponse(item.job, item.version)),
    };
  }
}
