import { Controller, Get, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationsService } from './applications.service';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';
import { toRecruiterApplicationListItemResponse } from './mappers/recruiter-application-response.mapper';

@Controller('recruiter/applications')
@Auth('RECRUITER')
export class RecruiterApplicationInboxController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: RecruiterApplicationsQueryDto,
  ) {
    const result = await this.applicationsService.listForRecruiter(user, query);
    return {
      ...result,
      items: result.items.map(toRecruiterApplicationListItemResponse),
      jobVersions: result.jobVersions.map((version) => ({
        id: version.publicId,
        versionNo: version.versionNo,
        versionStatus: version.versionStatus,
        title: version.title,
        publishedAt: version.publishedAt,
      })),
    };
  }
}
