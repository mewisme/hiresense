import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  JobSearchFiltersDto,
  PagedJobSearchQueryDto,
} from '../jobs/dto/job-search-filters.dto';
import { toPublicJobResponse } from '../jobs/mappers/public-job-response.mapper';
import { UpdateJobPreferencesDto } from './dto/update-job-preferences.dto';
import { JobPersonalizationService } from './job-personalization.service';

const PRIVATE_NO_STORE = 'private, no-store';

/** Candidate-owned job discovery; the identity always comes from the session. */
@Controller('candidates/me/jobs')
@Auth('CANDIDATE')
export class CandidateJobsController {
  constructor(private readonly personalization: JobPersonalizationService) {}

  @Get()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PagedJobSearchQueryDto,
  ) {
    const result = await this.personalization.list(user.id, query);
    return {
      items: result.items.map((item) => ({
        ...toPublicJobResponse(item.job, item.version),
        personalization: { reasons: item.reasons },
      })),
      pagination: result.pagination,
      personalization: result.personalization,
    };
  }

  @Post('search-signals')
  @HttpCode(204)
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimitExpensiveOperation()
  async recordSearch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: JobSearchFiltersDto,
  ): Promise<void> {
    await this.personalization.recordSearch(user.id, input);
  }

  @Get('preferences')
  @Header('Cache-Control', PRIVATE_NO_STORE)
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.personalization.getPreferences(user.id);
  }

  @Patch('preferences')
  @Header('Cache-Control', PRIVATE_NO_STORE)
  setPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: UpdateJobPreferencesDto,
  ) {
    return this.personalization.setActivityLearning(
      user.id,
      input.activityLearningEnabled,
    );
  }

  @Delete('history')
  @HttpCode(204)
  @Header('Cache-Control', PRIVATE_NO_STORE)
  async clearHistory(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.personalization.clearActivityHistory(user.id);
  }
}
