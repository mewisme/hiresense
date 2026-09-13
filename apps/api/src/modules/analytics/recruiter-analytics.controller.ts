import { Controller, Get, Param, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { RecruiterAnalyticsQueryDto } from './dto/recruiter-analytics-query.dto';
import { RecruiterAnalyticsService } from './recruiter-analytics.service';

@Controller('companies/:companyId/analytics')
@Auth('RECRUITER')
export class RecruiterAnalyticsController {
  constructor(private readonly analytics: RecruiterAnalyticsService) {}

  @Get()
  getCompanyAnalytics(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Query() query: RecruiterAnalyticsQueryDto,
  ) {
    return this.analytics.getCompanyAnalytics(user.id, companyId, query);
  }
}
