import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CompanyIndustriesRepository } from '../companies/repositories/company-industries.repository';
import { CompanyMembershipsRepository } from '../companies/repositories/company-memberships.repository';
import { CompaniesRepository } from '../companies/repositories/companies.repository';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import { normalizeCompanySlug } from '../companies/utils/company-slug.util';
import type {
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
import { AdminRepository } from './admin.repository';

export interface RecruiterCompanySnapshot {
  name: string;
  description: string;
  websiteUrl: string;
  headquartersAddress: string;
  companySizeMin: number;
  companySizeMax: number;
  industries: string[];
}

function recruiterCompanySnapshot(
  value: unknown,
): RecruiterCompanySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const company = (value as { company?: unknown }).company;
  if (!company || typeof company !== 'object' || Array.isArray(company))
    return null;
  const data = company as Record<string, unknown>;
  if (
    typeof data.name !== 'string' ||
    typeof data.description !== 'string' ||
    typeof data.websiteUrl !== 'string' ||
    typeof data.headquartersAddress !== 'string' ||
    typeof data.companySizeMin !== 'number' ||
    typeof data.companySizeMax !== 'number' ||
    !Array.isArray(data.industries) ||
    !data.industries.every((item) => typeof item === 'string')
  )
    return null;
  return {
    name: data.name,
    description: data.description,
    websiteUrl: data.websiteUrl,
    headquartersAddress: data.headquartersAddress,
    companySizeMin: data.companySizeMin,
    companySizeMax: data.companySizeMax,
    industries: data.industries,
  };
}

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
    private readonly companiesRepository: CompaniesRepository,
    private readonly membershipsRepository: CompanyMembershipsRepository,
    private readonly companyIndustriesRepository: CompanyIndustriesRepository,
    private readonly industriesRepository: IndustriesRepository,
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
        id: user.publicId,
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

  async listRecruiterRequests(query: AdminRecruiterRequestsQueryDto) {
    const result = await this.adminRepository.listRecruiterRequests(query);
    return {
      items: result.items.map((request) => ({
        id: request.publicId,
        status: request.status,
        company: recruiterCompanySnapshot(request.requestData),
        requester: {
          id: request.user.publicId,
          email: request.user.email,
          status: request.user.status,
          emailVerifiedAt: request.user.emailVerifiedAt,
        },
        approvedCompany: request.company
          ? {
              id: request.company.publicId,
              name: request.company.name,
              slug: request.company.slug,
            }
          : null,
        reviewedBy: request.reviewedBy
          ? { id: request.reviewedBy.publicId, email: request.reviewedBy.email }
          : null,
        reviewedAt: request.reviewedAt,
        decisionReason: request.decisionReason,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
      })),
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  async decideRecruiterRequest(
    actorUserId: bigint,
    requestId: string,
    dto: AdminRecruiterRequestDecisionDto,
  ) {
    const expectedConfirmation =
      dto.decision === 'APPROVED' ? 'APPROVE' : 'REJECT';
    if (dto.confirmation !== expectedConfirmation)
      throw new BadRequestException(
        `Confirmation must be ${expectedConfirmation}`,
      );

    return this.prisma.$transaction(async (tx) => {
      const internalRequestId =
        await this.adminRepository.lockRoleRequestByPublicId(requestId, tx);
      if (!internalRequestId)
        throw new NotFoundException('Recruiter request not found');
      const request = await this.adminRepository.findRoleRequestForReview(
        internalRequestId,
        tx,
      );
      if (!request || request.roleCode !== 'RECRUITER')
        throw new NotFoundException('Recruiter request not found');
      if (request.status !== 'PENDING')
        throw new BadRequestException(
          'Recruiter request has already been reviewed',
        );
      if (request.user.status !== 'ACTIVE' || !request.user.emailVerifiedAt)
        throw new BadRequestException(
          'Requester account must be active and verified',
        );
      const companySnapshot = recruiterCompanySnapshot(request.requestData);
      if (!companySnapshot)
        throw new BadRequestException(
          'Recruiter request contains invalid company data',
        );
      const reviewedAt = new Date();

      if (dto.decision === 'REJECTED') {
        await tx.roleRequest.update({
          where: { id: request.id },
          data: {
            status: 'REJECTED',
            reviewedByUserId: actorUserId,
            reviewedAt,
            decisionReason: dto.reason,
            updatedAt: reviewedAt,
          },
        });
        await this.auditService.record(
          {
            actorUserId,
            action: 'ADMIN_RECRUITER_REQUEST_REJECTED',
            entityType: 'ROLE_REQUEST',
            entityId: request.publicId,
            metadata: {
              requesterUserId: request.user.publicId,
              requesterEmail: request.user.email,
              companyName: companySnapshot.name,
              reason: dto.reason,
            },
          },
          tx,
        );
        return {
          id: request.publicId,
          status: 'REJECTED' as const,
          reviewedAt,
          reason: dto.reason,
        };
      }

      const baseSlug = normalizeCompanySlug(companySnapshot.name);
      if (!baseSlug)
        throw new BadRequestException(
          'Company name cannot produce a valid slug',
        );
      const company = await this.companiesRepository.create(
        {
          name: companySnapshot.name,
          slug: `${baseSlug}-${request.publicId.toLowerCase()}`,
          description: companySnapshot.description,
          websiteUrl: companySnapshot.websiteUrl,
          headquartersAddress: companySnapshot.headquartersAddress,
          companySizeMin: companySnapshot.companySizeMin,
          companySizeMax: companySnapshot.companySizeMax,
          createdByUserId: request.userId,
        },
        tx,
      );
      await this.membershipsRepository.create(
        {
          companyId: company.id,
          userId: request.userId,
          role: 'OWNER',
          status: 'ACTIVE',
          joinedAt: reviewedAt,
        },
        tx,
      );
      const industries = await this.industriesRepository.upsertByNames(
        companySnapshot.industries,
        tx,
      );
      await this.companyIndustriesRepository.replace(
        company.id,
        industries.map((industry) => industry.id),
        tx,
      );
      const recruiterRole = await tx.role.findUnique({
        where: { code: 'RECRUITER' },
      });
      if (!recruiterRole)
        throw new InternalServerErrorException(
          'Recruiter role is not configured',
        );
      await tx.userRole.upsert({
        where: {
          userId_roleId: { userId: request.userId, roleId: recruiterRole.id },
        },
        update: {},
        create: { userId: request.userId, roleId: recruiterRole.id },
      });
      await tx.roleRequest.update({
        where: { id: request.id },
        data: {
          status: 'APPROVED',
          reviewedByUserId: actorUserId,
          reviewedAt,
          decisionReason: dto.reason,
          companyId: company.id,
          updatedAt: reviewedAt,
        },
      });
      await this.auditService.record(
        {
          actorUserId,
          action: 'ADMIN_RECRUITER_REQUEST_APPROVED',
          entityType: 'ROLE_REQUEST',
          entityId: request.publicId,
          metadata: {
            requesterUserId: request.user.publicId,
            requesterEmail: request.user.email,
            companyId: company.publicId,
            companyName: company.name,
            reason: dto.reason,
          },
        },
        tx,
      );
      return {
        id: request.publicId,
        status: 'APPROVED' as const,
        reviewedAt,
        reason: dto.reason,
        company: {
          id: company.publicId,
          name: company.name,
          slug: company.slug,
        },
      };
    });
  }

  async listCompanies(query: AdminCompaniesQueryDto) {
    const result = await this.adminRepository.listCompanies(query);
    return {
      items: result.items.map((company) => ({
        id: company.publicId,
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
    return {
      id: company.publicId,
      name: company.name,
      slug: company.slug,
      status: company.status,
      createdAt: company.createdAt,
      updatedAt: company.updatedAt,
      memberships: company.memberships.map((membership) => ({
        id: membership.id.toString(),
        role: membership.role,
        status: membership.status,
        joinedAt: membership.joinedAt,
        createdAt: membership.createdAt,
        user: {
          id: membership.user.publicId,
          email: membership.user.email,
          status: membership.user.status,
          lastLoginAt: membership.user.lastLoginAt,
        },
      })),
    };
  }

  async listJobs(query: AdminJobsQueryDto) {
    const result = await this.adminRepository.listJobs(query);
    return {
      items: result.items.map((job) => ({
        id: job.publicId,
        slug: job.slug,
        status: job.status,
        company: {
          id: job.company.publicId,
          name: job.company.name,
          slug: job.company.slug,
        },
        currentPublishedVersion:
          job.job_versions_jobs_current_published_version_id_idTojob_versions
            ? {
                id: job
                  .job_versions_jobs_current_published_version_id_idTojob_versions
                  .publicId,
                versionNo:
                  job
                    .job_versions_jobs_current_published_version_id_idTojob_versions
                    .versionNo,
                title:
                  job
                    .job_versions_jobs_current_published_version_id_idTojob_versions
                    .title,
                publishedAt:
                  job
                    .job_versions_jobs_current_published_version_id_idTojob_versions
                    .publishedAt,
              }
            : null,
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
      items: result.items.map((application) => ({
        id: application.publicId,
        source: application.source,
        appliedAt: application.appliedAt,
        withdrawnAt: application.withdrawnAt,
        createdAt: application.createdAt,
        candidateProfile: {
          id: application.candidateProfile.publicId,
          fullName: application.candidateProfile.fullName,
          user: application.candidateProfile.user,
        },
        currentStage: application.currentStage,
        job: {
          id: application.job.publicId,
          slug: application.job.slug,
          company: {
            id: application.job.company.publicId,
            name: application.job.company.name,
          },
        },
        jobVersion: application.jobVersion,
        currentMatchRun: application.currentMatchRun
          ? {
              id: application.currentMatchRun.publicId,
              status: application.currentMatchRun.status,
              errorCode: application.currentMatchRun.errorCode,
              pipelineVersion: application.currentMatchRun.pipelineVersion,
            }
          : null,
      })),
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
    actorUserId: bigint,
    actorPublicId: string,
    userId: string,
    dto: AdminUserStatusDto,
  ) {
    if (actorPublicId === userId)
      throw new BadRequestException(
        'Admin cannot change their own account status',
      );
    const expectedConfirmation = dto.status === 'ACTIVE' ? 'ENABLE' : 'DISABLE';
    if (dto.confirmation !== expectedConfirmation)
      throw new BadRequestException(
        `Confirmation must be ${expectedConfirmation}`,
      );

    return this.prisma.$transaction(async (tx) => {
      const internalUserId = await this.adminRepository.lockUserByPublicId(
        userId,
        tx,
      );
      if (!internalUserId) throw new NotFoundException('User not found');
      const user = await this.adminRepository.findUserOperationalById(
        internalUserId,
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

      await this.adminRepository.updateUserStatus(
        internalUserId,
        dto.status,
        tx,
      );
      const sessionsRevoked =
        dto.status === 'DISABLED'
          ? await this.adminRepository.revokeActiveUserSessions(
              internalUserId,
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
        id: user.publicId,
        email: user.email,
        status: dto.status,
        roles: user.userRoles.map((item) => item.role.code),
        sessionsRevoked,
      };
    });
  }

  async changeCompanyStatus(
    actorUserId: bigint,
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
      const internalCompanyId =
        await this.adminRepository.lockCompanyByPublicId(companyId, tx);
      if (!internalCompanyId) throw new NotFoundException('Company not found');
      const company = await this.adminRepository.findCompanyOperationalById(
        internalCompanyId,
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

      await this.adminRepository.updateCompanyStatus(
        internalCompanyId,
        dto.status,
        tx,
      );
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
        id: company.publicId,
        name: company.name,
        slug: company.slug,
        status: dto.status,
      };
    });
  }
}
