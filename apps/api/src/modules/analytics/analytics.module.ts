import { Module } from '@nestjs/common';
import { MetricsModule } from '../../infrastructure/metrics/metrics.module';
import { AuthModule } from '../auth/auth.module';
import { CompanyAccessModule } from '../companies/company-access.module';
import { RecruiterAnalyticsController } from './recruiter-analytics.controller';
import { RecruiterAnalyticsRepository } from './recruiter-analytics.repository';
import { RecruiterAnalyticsService } from './recruiter-analytics.service';

@Module({
  imports: [AuthModule, CompanyAccessModule, MetricsModule],
  controllers: [RecruiterAnalyticsController],
  providers: [RecruiterAnalyticsService, RecruiterAnalyticsRepository],
})
export class AnalyticsModule {}
