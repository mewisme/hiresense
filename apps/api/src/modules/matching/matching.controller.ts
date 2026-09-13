import { Controller, Get, Param, Post } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { toApplicationMatchRunResponse } from './mappers/application-match-run-response.mapper';
import { MatchingService } from './matching.service';

@Controller('companies/:companyId/applications/:applicationId/matching')
@Auth('RECRUITER')
export class MatchingController {
  constructor(private readonly matchingService: MatchingService) {}

  @Post('runs')
  @RateLimitExpensiveOperation()
  async run(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return toApplicationMatchRunResponse(
      await this.matchingService.runForRecruiter(
        companyId,
        applicationId,
        user.id,
      ),
      { includeDiagnostics: true },
    );
  }

  @Post('semantic-runs')
  @RateLimitExpensiveOperation()
  async runSemantic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return toApplicationMatchRunResponse(
      await this.matchingService.runSemanticForRecruiter(
        companyId,
        applicationId,
        user.id,
      ),
      { includeDiagnostics: true },
    );
  }

  @Post('hybrid-runs')
  @RateLimitExpensiveOperation()
  async runHybrid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return toApplicationMatchRunResponse(
      await this.matchingService.runHybridForRecruiter(
        companyId,
        applicationId,
        user.id,
      ),
      { includeDiagnostics: true },
    );
  }

  @Get('current')
  async getCurrent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return toApplicationMatchRunResponse(
      await this.matchingService.getCurrentForRecruiter(
        companyId,
        applicationId,
        user.id,
      ),
      { includeDiagnostics: true },
    );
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
        user.id,
      ),
      { includeDiagnostics: true },
    );
  }
}
