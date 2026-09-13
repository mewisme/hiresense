import { Controller, Get } from '@nestjs/common';
import { PublicDiscoveryService } from './public-discovery.service';

@Controller('discovery')
export class PublicDiscoveryController {
  constructor(
    private readonly publicDiscoveryService: PublicDiscoveryService,
  ) {}

  @Get('job-facets')
  getJobFacets() {
    return this.publicDiscoveryService.getJobFacets();
  }
}
