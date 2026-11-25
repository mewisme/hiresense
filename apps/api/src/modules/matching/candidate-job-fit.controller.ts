import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { CvJobInsightsView } from '@hiresense/types';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CvJobInsightsService } from './assessments/cv-job-insights.service';
import { CandidateJobFitRequestDto } from './dto/candidate-job-fit.dto';

/**
 * Pre-apply fit preview. Reading never creates a run; only an explicit POST
 * does. Nothing here creates an application, audit event or notification.
 */
@Controller('candidates/me/jobs/:jobId/fit')
@Auth('CANDIDATE')
export class CandidateJobFitController {
  constructor(private readonly insights: CvJobInsightsService) {}

  @Get()
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
    @Query('resumeVersionId', ParsePublicIdPipe) resumeVersionId: string,
  ): Promise<CvJobInsightsView> {
    return this.insights.getPreview(user.id, jobId, resumeVersionId);
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  request(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
    @Body() body: CandidateJobFitRequestDto,
  ): Promise<CvJobInsightsView> {
    return this.insights.requestPreview(user.id, jobId, body.resumeVersionId);
  }
}
