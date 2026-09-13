import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompanyStatusDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminRecruiterRequestDecisionDto,
  AdminRecruiterRequestsQueryDto,
  AdminUserStatusDto,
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

  @Get('recruiter-requests')
  listRecruiterRequests(@Query() query: AdminRecruiterRequestsQueryDto) {
    return this.adminService.listRecruiterRequests(query);
  }

  @Patch('recruiter-requests/:requestId')
  decideRecruiterRequest(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('requestId', ParsePublicIdPipe) requestId: string,
    @Body() dto: AdminRecruiterRequestDecisionDto,
  ) {
    return this.adminService.decideRecruiterRequest(actor.id, requestId, dto);
  }

  @Patch('users/:userId/status')
  changeUserStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('userId', ParsePublicIdPipe) userId: string,
    @Body() dto: AdminUserStatusDto,
  ) {
    return this.adminService.changeUserStatus(
      actor.id,
      actor.publicId,
      userId,
      dto,
    );
  }

  @Get('companies')
  listCompanies(@Query() query: AdminCompaniesQueryDto) {
    return this.adminService.listCompanies(query);
  }

  @Get('companies/:companyId')
  getCompany(@Param('companyId', ParsePublicIdPipe) companyId: string) {
    return this.adminService.getCompany(companyId);
  }

  @Patch('companies/:companyId/status')
  changeCompanyStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Body() dto: AdminCompanyStatusDto,
  ) {
    return this.adminService.changeCompanyStatus(actor.id, companyId, dto);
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
