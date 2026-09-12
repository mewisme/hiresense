import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompanyStatusDto,
  AdminCompaniesQueryDto,
  AdminJobsQueryDto,
  AdminUserStatusDto,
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
    private readonly prisma: PrismaService,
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

  async changeUserStatus(
    actorUserId: string,
    userId: string,
    dto: AdminUserStatusDto,
  ) {
    if (actorUserId === userId)
      throw new BadRequestException(
        'Admin cannot change their own account status',
      );
    const expectedConfirmation = dto.status === 'ACTIVE' ? 'ENABLE' : 'DISABLE';
    if (dto.confirmation !== expectedConfirmation)
      throw new BadRequestException(
        `Confirmation must be ${expectedConfirmation}`,
      );

    return this.prisma.$transaction(async (tx) => {
      const exists = await this.adminRepository.lockUserById(userId, tx);
      if (!exists) throw new NotFoundException('User not found');
      const user = await this.adminRepository.findUserOperationalById(
        userId,
        tx,
      );
      if (!user) throw new NotFoundException('User not found');
      if (user.status === 'DELETED')
        throw new BadRequestException(
          'Deleted accounts cannot be reactivated or disabled',
        );
      if (dto.status === 'ACTIVE' && user.status !== 'DISABLED')
        throw new BadRequestException('Only disabled accounts can be enabled');
      if (
        dto.status === 'DISABLED' &&
        user.status !== 'ACTIVE' &&
        user.status !== 'PENDING_VERIFICATION'
      )
        throw new BadRequestException(
          'Account cannot be disabled from its current status',
        );

      await this.adminRepository.updateUserStatus(userId, dto.status, tx);
      const sessionsRevoked =
        dto.status === 'DISABLED'
          ? await this.adminRepository.revokeActiveUserSessions(
              userId,
              new Date(),
              tx,
            )
          : 0;
      await this.auditService.record(
        {
          actorUserId,
          action:
            dto.status === 'ACTIVE'
              ? 'ADMIN_USER_ENABLED'
              : 'ADMIN_USER_DISABLED',
          entityType: 'USER',
          entityId: userId,
          metadata: {
            previousStatus: user.status,
            nextStatus: dto.status,
            reason: dto.reason,
            sessionsRevoked,
          },
        },
        tx,
      );

      return {
        id: user.id,
        email: user.email,
        status: dto.status,
        roles: user.userRoles.map((item) => item.role.code),
        sessionsRevoked,
      };
    });
  }

  async changeCompanyStatus(
    actorUserId: string,
    companyId: string,
    dto: AdminCompanyStatusDto,
  ) {
    const expectedConfirmation =
      dto.status === 'ACTIVE' ? 'REACTIVATE' : 'SUSPEND';
    if (dto.confirmation !== expectedConfirmation)
      throw new BadRequestException(
        `Confirmation must be ${expectedConfirmation}`,
      );

    return this.prisma.$transaction(async (tx) => {
      const exists = await this.adminRepository.lockCompanyById(companyId, tx);
      if (!exists) throw new NotFoundException('Company not found');
      const company = await this.adminRepository.findCompanyOperationalById(
        companyId,
        tx,
      );
      if (!company || company.deletedAt)
        throw new NotFoundException('Company not found');
      if (company.status === 'ARCHIVED')
        throw new BadRequestException(
          'Archived companies cannot be reactivated or suspended',
        );
      if (dto.status === 'ACTIVE' && company.status !== 'SUSPENDED')
        throw new BadRequestException(
          'Only suspended companies can be reactivated',
        );
      if (dto.status === 'SUSPENDED' && company.status !== 'ACTIVE')
        throw new BadRequestException('Only active companies can be suspended');

      await this.adminRepository.updateCompanyStatus(companyId, dto.status, tx);
      await this.auditService.record(
        {
          actorUserId,
          action:
            dto.status === 'ACTIVE'
              ? 'ADMIN_COMPANY_REACTIVATED'
              : 'ADMIN_COMPANY_SUSPENDED',
          entityType: 'COMPANY',
          entityId: companyId,
          metadata: {
            previousStatus: company.status,
            nextStatus: dto.status,
            reason: dto.reason,
          },
        },
        tx,
      );

      return {
        id: company.id,
        name: company.name,
        slug: company.slug,
        status: dto.status,
      };
    });
  }
}
