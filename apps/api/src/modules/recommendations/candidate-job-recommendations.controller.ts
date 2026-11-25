import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { getRequestId } from '../../common/request-context';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';
import { CreateCandidateRecommendationRunDto } from './dto/create-candidate-recommendation-run.dto';
import { RecommendationItemsQueryDto } from './dto/recommendation-items-query.dto';

@Controller('candidates/me/job-recommendations')
@Auth('CANDIDATE')
export class CandidateJobRecommendationsController {
  constructor(
    private readonly recommendations: CandidateJobRecommendationsService,
  ) {}

  @Post('runs')
  @RateLimitExpensiveOperation()
  createRun(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateCandidateRecommendationRunDto,
  ) {
    return this.recommendations.createRun(user.id, input, getRequestId());
  }

  @Get('runs/:runId')
  getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('runId', ParsePublicIdPipe) runId: string,
  ) {
    return this.recommendations.getRun(user.id, runId);
  }

  @Get('runs/:runId/items')
  listItems(
    @CurrentUser() user: AuthenticatedUser,
    @Param('runId', ParsePublicIdPipe) runId: string,
    @Query() query: RecommendationItemsQueryDto,
  ) {
    return this.recommendations.listItems(
      user.id,
      runId,
      query.page,
      query.limit,
    );
  }
}
