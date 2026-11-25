import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationsService } from './applications.service';
import { toApplicationResponse } from './mappers/application-response.mapper';
import { CandidateApplicationsQueryDto } from './dto/application-list-query.dto';
import {
  toCandidateApplicationDetailResponse,
  toCandidateApplicationListItemResponse,
} from './mappers/candidate-application-response.mapper';

@Controller('candidates/me/applications')
@Auth('CANDIDATE')
export class CandidateApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get()
  async listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CandidateApplicationsQueryDto,
  ) {
    const result = await this.applicationsService.listMine(user.id, query);
    return {
      ...result,
      items: result.items.map(toCandidateApplicationListItemResponse),
    };
  }

  @Get(':applicationId')
  async getMine(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const result = await this.applicationsService.getMine(
      applicationId,
      user.id,
    );
    return toCandidateApplicationDetailResponse(
      result.application,
      result.history,
    );
  }

  @Post(':applicationId/withdraw')
  async withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const result = await this.applicationsService.withdraw(
      applicationId,
      user.id,
    );
    return toApplicationResponse(result.application, result.currentStage);
  }
}
