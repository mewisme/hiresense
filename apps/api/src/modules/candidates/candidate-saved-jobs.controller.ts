import { Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { SavedJobsService } from './saved-jobs.service';

@Controller('candidates/me/saved-jobs')
@Auth('CANDIDATE')
export class CandidateSavedJobsController {
  constructor(private readonly savedJobsService: SavedJobsService) {}

  @Get(':jobId')
  status(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    return this.savedJobsService.status(user.id, jobId);
  }

  @Put(':jobId')
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    return this.savedJobsService.save(user.id, jobId);
  }

  @Delete(':jobId')
  unsave(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    return this.savedJobsService.unsave(user.id, jobId);
  }
}
