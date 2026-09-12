import { Controller, Get, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import {
  AdminAiRunsQueryDto,
  AdminCompaniesQueryDto,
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

  @Get('ai-runs')
  listAiRuns(@Query() query: AdminAiRunsQueryDto) {
    return this.adminService.listAiRuns(query);
  }
}
