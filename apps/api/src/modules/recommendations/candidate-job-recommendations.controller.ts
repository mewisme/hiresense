import { Controller, Get, Query } from '@nestjs/common';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';
import { CandidateJobRecommendationsQueryDto } from './dto/candidate-job-recommendations-query.dto';

@Controller('candidates/me/job-recommendations')
@Auth('CANDIDATE')
export class CandidateJobRecommendationsController {
  constructor(
    private readonly recommendations: CandidateJobRecommendationsService,
  ) {}

  @Get()
  @RateLimitExpensiveOperation()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CandidateJobRecommendationsQueryDto,
  ) {
    return this.recommendations.list(user.id, query);
  }
}
