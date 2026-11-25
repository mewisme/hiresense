import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ConfirmInterviewDto } from './dto/confirm-interview.dto';
import { toCandidateInterviewResponse } from './interview-response.mapper';
import { InterviewsService } from './interviews.service';
@Controller('candidates/me/applications/:applicationId/interviews')
@Auth('CANDIDATE')
export class CandidateInterviewsController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const interviews = await this.interviewsService.listForCandidate(
      applicationId,
      user.id,
    );
    return interviews.map(toCandidateInterviewResponse);
  }

  @Post(':interviewId/confirm')
  @HttpCode(HttpStatus.OK)
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Param('interviewId', ParsePublicIdPipe) interviewId: string,
    @Body() dto: ConfirmInterviewDto,
  ) {
    const result = await this.interviewsService.confirmCandidate(
      applicationId,
      interviewId,
      user.id,
      dto,
    );
    return toCandidateInterviewResponse(result);
  }
}
