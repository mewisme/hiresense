import { Controller, Get, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationFilterOptionsService } from './application-filter-options.service';
import { ApplicationFilterOptionsQueryDto } from './dto/application-filter-options-query.dto';

@Controller('recruiter/applications/filter-options')
@Auth('RECRUITER')
export class RecruiterApplicationFilterOptionsController {
  constructor(private readonly options: ApplicationFilterOptionsService) {}
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ApplicationFilterOptionsQueryDto,
  ) {
    return this.options.list(user, 'recruiter', query);
  }
}

@Controller('candidates/me/applications/filter-options')
@Auth('CANDIDATE')
export class CandidateApplicationFilterOptionsController {
  constructor(private readonly options: ApplicationFilterOptionsService) {}
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ApplicationFilterOptionsQueryDto,
  ) {
    return this.options.list(user, 'candidate', query);
  }
}

@Controller('admin/applications/filter-options')
@Auth('ADMIN')
export class AdminApplicationFilterOptionsController {
  constructor(private readonly options: ApplicationFilterOptionsService) {}
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ApplicationFilterOptionsQueryDto,
  ) {
    return this.options.list(user, 'admin', query);
  }
}
