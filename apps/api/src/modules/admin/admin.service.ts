import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminUsersQueryDto,
} from './admin.dto';
import { AdminRepository } from './admin.repository';

function toCountMap(rows: Array<{ status: string; _count: { _all: number } }>) {
  return Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
}

function pagination(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

@Injectable()
export class AdminService {
  constructor(
    private readonly adminRepository: AdminRepository,
    private readonly auditService: AuditService,
  ) {}

  async getOverview() {
    const result = await this.adminRepository.getOverview();
    return {
      users: toCountMap(result.users),
      companies: toCountMap(result.companies),
      jobs: toCountMap(result.jobs),
      applications: result.applications,
      activePipelines: result.pipelines,
      failedAiRuns: {
        resumeParse: result.failedResumeParses,
        jobIntelligence: result.failedJobRuns,
        applicationMatch: result.failedMatchRuns,
        total:
          result.failedResumeParses +
          result.failedJobRuns +
          result.failedMatchRuns,
      },
    };
  }

  async listUsers(query: AdminUsersQueryDto) {
    const result = await this.adminRepository.listUsers(query);
    return {
      items: result.items.map((user) => ({
        id: user.id,
        email: user.email,
        status: user.status,
        roles: user.userRoles.map((item) => item.role.code),
        emailVerifiedAt: user.emailVerifiedAt,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        deletedAt: user.deletedAt,
      })),
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async listCompanies(query: AdminCompaniesQueryDto) {
    const result = await this.adminRepository.listCompanies(query);
    return {
      items: result.items.map((company) => ({
        id: company.id,
        name: company.name,
        slug: company.slug,
        status: company.status,
        membershipCount: company._count.memberships,
        jobCount: company._count.jobs,
        createdAt: company.createdAt,
        updatedAt: company.updatedAt,
      })),
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async getCompany(companyId: string) {
    const company =
      await this.adminRepository.findCompanyWithMembers(companyId);
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  async listJobs(query: AdminJobsQueryDto) {
    const result = await this.adminRepository.listJobs(query);
    return {
      items: result.items.map((job) => ({
        id: job.id,
        slug: job.slug,
        status: job.status,
        company: job.company,
        currentPublishedVersion:
          job.job_versions_jobs_current_published_version_id_idTojob_versions,
        applicationCount: job._count.applications,
        firstPublishedAt: job.firstPublishedAt,
        closedAt: job.closedAt,
        createdAt: job.createdAt,
      })),
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async listApplications(query: AdminApplicationsQueryDto) {
    const result = await this.adminRepository.listApplications(query);
    return {
      items: result.items,
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async listAiRuns(query: AdminAiRunsQueryDto) {
    const result = await this.adminRepository.listAiRuns(query);
    return {
      items: result.items,
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async listAuditEvents(query: AdminAuditEventsQueryDto) {
    const result = await this.auditService.list(query.page, query.limit);
    return {
      items: result.items,
      pagination: pagination(query.page, query.limit, result.total),
    };
  }
}
