import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CancelInterviewDto } from './dto/cancel-interview.dto';
import { CreateInterviewDto } from './dto/create-interview.dto';
import { RescheduleInterviewDto } from './dto/reschedule-interview.dto';
import { toRecruiterInterviewResponse } from './interview-response.mapper';
import { InterviewsService } from './interviews.service';

@Controller('companies/:companyId/applications/:applicationId/interviews')
@Auth('RECRUITER')
export class RecruiterInterviewsController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const interviews = await this.interviewsService.listForRecruiter(
      companyId,
      applicationId,
      user.id,
    );
    return interviews.map(toRecruiterInterviewResponse);
  }

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Body() dto: CreateInterviewDto,
  ) {
    const interview = await this.interviewsService.create(
      companyId,
      applicationId,
      user.id,
      dto,
    );
    return toRecruiterInterviewResponse(interview);
  }

  @Patch(':interviewId')
  async reschedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Param('interviewId', ParsePublicIdPipe) interviewId: string,
    @Body() dto: RescheduleInterviewDto,
  ) {
    const interview = await this.interviewsService.reschedule(
      companyId,
      applicationId,
      interviewId,
      user.id,
      dto,
    );
    return toRecruiterInterviewResponse(interview);
  }

  @Post(':interviewId/cancel')
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Param('interviewId', ParsePublicIdPipe) interviewId: string,
    @Body() dto: CancelInterviewDto,
  ) {
    const interview = await this.interviewsService.cancel(
      companyId,
      applicationId,
      interviewId,
      user.id,
      dto,
    );
    return toRecruiterInterviewResponse(interview);
  }
}
