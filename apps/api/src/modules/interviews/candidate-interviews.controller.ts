import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { toCandidateInterviewResponse } from './interview-response.mapper';
import { InterviewsService } from './interviews.service';

@Controller('candidates/me/applications/:applicationId/interviews')
@Auth('CANDIDATE')
export class CandidateInterviewsController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    const interviews = await this.interviewsService.listForCandidate(
      applicationId,
      user.id,
    );
    return interviews.map(toCandidateInterviewResponse);
  }
}
