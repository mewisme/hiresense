import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { MetricsBearerGuard } from './metrics-bearer.guard';
import { MetricsService } from './metrics.service';

@Controller('metrics')
@UseGuards(MetricsBearerGuard)
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get()
  async getMetrics(@Res({ passthrough: true }) response: Response) {
    response.setHeader('content-type', this.metricsService.contentType);
    return this.metricsService.render();
  }
}
