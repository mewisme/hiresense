import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import type { RecruiterCvJobInsightsView } from '@hiresense/types';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationMatchingService } from './application-matching.service';
import type { ApplicationMatchRunStatusDto } from './dto/application-matching.dto';
import { toApplicationMatchRunResponse } from './mappers/application-match-run-response.mapper';
import { MatchingService } from './matching.service';
import { CvJobInsightsService } from './assessments/cv-job-insights.service';

@Controller('companies/:companyId/applications/:applicationId/matching')
@Auth('RECRUITER')
export class MatchingController {
  constructor(
    private readonly matchingService: MatchingService,
    private readonly applicationMatchingService: ApplicationMatchingService,
    private readonly insights: CvJobInsightsService,
  ) {}

  /** Grounded strengths/clarifications; independent of score tracking. */
  @Get('insights')
  getInsights(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<RecruiterCvJobInsightsView> {
    return this.insights.getForRecruiter(companyId, applicationId, user);
  }

  @Post('insights/requests')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  requestInsights(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<RecruiterCvJobInsightsView> {
    return this.insights.requestForRecruiter(companyId, applicationId, user);
  }

  @Post('runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  async run(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<ApplicationMatchRunStatusDto> {
    const application =
      await this.matchingService.requireRecruiterApplicationManage(
        companyId,
        applicationId,
        user,
      );
    const run = await this.applicationMatchingService.enqueue(
      application,
      'baseline',
      { userInitiated: true },
    );
    return applicationMatchRunStatusDto(run, 'baseline');
  }

  @Post('semantic-runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  async runSemantic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<ApplicationMatchRunStatusDto> {
    const application =
      await this.matchingService.requireRecruiterApplicationManage(
        companyId,
        applicationId,
        user,
      );
    const run = await this.applicationMatchingService.enqueue(
      application,
      'semantic',
      { userInitiated: true },
    );
    return applicationMatchRunStatusDto(run, 'semantic');
  }

  @Post('hybrid-runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimitExpensiveOperation()
  async runHybrid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ): Promise<ApplicationMatchRunStatusDto> {
    const application =
      await this.matchingService.requireRecruiterApplicationManage(
        companyId,
        applicationId,
        user,
      );
    const run = await this.applicationMatchingService.enqueue(
      application,
      'hybrid',
      { userInitiated: true },
    );
    return applicationMatchRunStatusDto(run, 'hybrid');
  }

  @Get('current')
  async getCurrent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const run = await this.matchingService.getCurrentForRecruiter(
      companyId,
      applicationId,
      user,
    );
    return run
      ? toApplicationMatchRunResponse(run, { includeDiagnostics: false })
      : null;
  }

  @Get('runs/:matchRunId')
  async getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Param('matchRunId', ParsePublicIdPipe) matchRunId: string,
  ) {
    return toApplicationMatchRunResponse(
      await this.matchingService.getRunForRecruiter(
        companyId,
        applicationId,
        matchRunId,
        user,
      ),
      { includeDiagnostics: false },
    );
  }
}

function applicationMatchRunStatusDto(
  run: {
    publicId: string;
    status: string;
    createdAt: Date;
  },
  pipeline: 'baseline' | 'semantic' | 'hybrid',
): ApplicationMatchRunStatusDto {
  const normalized: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' =
    run.status === 'PROCESSING'
      ? 'PROCESSING'
      : run.status === 'SUCCEEDED'
        ? 'SUCCEEDED'
        : run.status === 'FAILED'
          ? 'FAILED'
          : 'PENDING';
  return {
    runId: run.publicId,
    pipeline,
    status: normalized,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.createdAt.toISOString(),
  };
}
