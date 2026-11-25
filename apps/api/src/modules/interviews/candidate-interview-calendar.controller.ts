import { Controller, Get, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { InterviewRangeQueryDto } from './dto/interview-range-query.dto';
import { toCandidateCalendarItem } from './interview-response.mapper';
import { InterviewsService } from './interviews.service';

@Controller('candidates/me/interviews')
@Auth('CANDIDATE')
export class CandidateInterviewCalendarController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: InterviewRangeQueryDto,
  ) {
    const interviews = await this.interviewsService.listCandidateCalendar(
      user.id,
      query,
    );
    return interviews.map(toCandidateCalendarItem);
  }
}
