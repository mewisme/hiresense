import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminUsersQueryDto,
} from './admin.dto';
import { AdminService } from './admin.service';

@Controller('admin')
@Auth('ADMIN')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('overview')
  getOverview() {
    return this.adminService.getOverview();
  }

  @Get('users')
  listUsers(@Query() query: AdminUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Get('companies')
  listCompanies(@Query() query: AdminCompaniesQueryDto) {
    return this.adminService.listCompanies(query);
  }

  @Get('companies/:companyId')
  getCompany(@Param('companyId', new ParseUUIDPipe()) companyId: string) {
    return this.adminService.getCompany(companyId);
  }

  @Get('jobs')
  listJobs(@Query() query: AdminJobsQueryDto) {
    return this.adminService.listJobs(query);
  }

  @Get('applications')
  listApplications(@Query() query: AdminApplicationsQueryDto) {
    return this.adminService.listApplications(query);
  }

  @Get('ai-runs')
  listAiRuns(@Query() query: AdminAiRunsQueryDto) {
    return this.adminService.listAiRuns(query);
  }

  @Get('audit-events')
  listAuditEvents(@Query() query: AdminAuditEventsQueryDto) {
    return this.adminService.listAuditEvents(query);
  }
}
