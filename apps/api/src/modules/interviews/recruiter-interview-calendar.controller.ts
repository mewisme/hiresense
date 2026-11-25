import { Controller, Get, Param, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { InterviewRangeQueryDto } from './dto/interview-range-query.dto';
import { toRecruiterCalendarItem } from './interview-response.mapper';
import { InterviewsService } from './interviews.service';

@Controller('companies/:companyId/interviews')
@Auth('RECRUITER')
export class RecruiterInterviewCalendarController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Query() query: InterviewRangeQueryDto,
  ) {
    const interviews = await this.interviewsService.listCompanyCalendar(
      companyId,
      user,
      query,
    );
    return interviews.map(toRecruiterCalendarItem);
  }
}
