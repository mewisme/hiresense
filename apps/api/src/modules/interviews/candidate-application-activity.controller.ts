import { Controller, Get, Param } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { InterviewsService } from './interviews.service';

@Controller('candidates/me/applications/:applicationId/activity')
@Auth('CANDIDATE')
export class CandidateApplicationActivityController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return this.interviewsService.listActivityForCandidate(
      applicationId,
      user.id,
    );
  }
}
