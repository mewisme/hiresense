import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import type { CvJobInsightsView } from '@hiresense/types';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CvJobInsightsService } from './assessments/cv-job-insights.service';

/**
 * Candidate view of a submitted application's CV/JD assessment: grounded
 * strengths only. No score, relevance class, model or pipeline identity.
 */
@Controller('candidates/me/applications/:applicationId/matching')
@Auth('CANDIDATE')
export class CandidateMatchingController {
  constructor(private readonly insights: CvJobInsightsService) {}

  @Get('current')
  getCurrent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<CvJobInsightsView> {
    return this.insights.getForCandidate(user.id, applicationId);
  }

  @Post('requests')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  requestAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<CvJobInsightsView> {
    return this.insights.requestForCandidate(user.id, applicationId);
  }
}
