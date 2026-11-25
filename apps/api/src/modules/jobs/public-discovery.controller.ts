import { createHash } from 'node:crypto';
import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PublicJobsQueryDto } from './dto/public-jobs-query.dto';
import { PublicDiscoveryService } from './public-discovery.service';

@Controller('discovery')
export class PublicDiscoveryController {
  constructor(
    private readonly publicDiscoveryService: PublicDiscoveryService,
  ) {}

  @Get('job-facets')
  async getJobFacets(
    @Query() query: PublicJobsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Facets-Mode', 'cross-filter');
    const facets = await this.publicDiscoveryService.getJobFacets(query);
    const etag = `"${createHash('sha256')
      .update(JSON.stringify(facets))
      .digest('hex')
      .slice(0, 16)}"`;
    res.setHeader('ETag', etag);
    return facets;
  }
}
