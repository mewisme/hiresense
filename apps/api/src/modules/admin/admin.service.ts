import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AiRunRealtimeNotifier } from '../ai-run-recovery/ai-run-realtime.notifier';
import { resolveNotificationsConfig } from '../../config/notifications.config';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AiRunRecoveryRepository } from '../ai-run-recovery/ai-run-recovery.repository';
import type { AiRunRetryType } from '../ai-run-recovery/ai-run-recovery.constants';
import { AuditService } from '../audit/audit.service';
import { assertApplicationDateRange } from '../applications/dto/application-list-query.dto';
import { CompanyIndustriesRepository } from '../companies/repositories/company-industries.repository';
import { CompanyMembershipsRepository } from '../companies/repositories/company-memberships.repository';
import { CompaniesRepository } from '../companies/repositories/companies.repository';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import { normalizeCompanySlug } from '../companies/utils/company-slug.util';
import type {
  AdminAiRunRetryDto,
  AdminApplicationsQueryDto,
  AdminAiRunsQueryDto,
  AdminAuditEventsQueryDto,
  AdminCompanyStatusDto,
  AdminCompaniesQueryDto,
  AdminJobStatusDto,
  AdminJobsQueryDto,
  AdminRecruiterRequestDecisionDto,
  AdminRecruiterRequestsQueryDto,
  AdminUserStatusDto,
  AdminUsersQueryDto,
  AdminCompanyOwnerDto,
  AdminRecruitersQueryDto,
  AdminNotificationOperationsQueryDto,
} from './admin.dto';
import { assertApplicationDeadlineOpen } from '../jobs/utils/application-deadline';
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
    private readonly aiRunRecoveryRepository: AiRunRecoveryRepository,
    private readonly runRealtime: AiRunRealtimeNotifier,
    private readonly realtime: DomainRealtimePublisher,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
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
        recommendation: result.failedRecommendationRuns,
        total:
          result.failedResumeParses +
          result.failedJobRuns +
          result.failedMatchRuns +
          result.failedRecommendationRuns,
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

  async listEligibleRecruiters(query: AdminRecruitersQueryDto) {
    const { items, total } =
      await this.adminRepository.listEligibleRecruiters(query);
    return {
      items: items.map((user) => ({
        id: user.publicId,
        email: user.email,
        fullName: user.recruiterProfile?.fullName ?? null,
      })),
      pagination: pagination(query.page, query.limit, total),
    };
  }

  async assignCompanyOwner(
    actorUserId: bigint,
    companyId: string,
    dto: AdminCompanyOwnerDto,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const internalCompanyId =
        await this.adminRepository.lockCompanyByPublicId(companyId, tx);
      if (!internalCompanyId) throw new NotFoundException('Company not found');
      const company = await this.adminRepository.findCompanyOperationalById(
        internalCompanyId,
        tx,
      );
      if (!company || company.deletedAt)
        throw new NotFoundException('Company not found');

      const targetId = await this.adminRepository.lockUserByPublicId(
        dto.newOwnerUserId,
        tx,
      );
      if (!targetId) throw new NotFoundException('User not found');
      const target = await this.adminRepository.findEligibleRecruiterById(
        targetId,
        tx,
      );
      if (!target)
        throw new BadRequestException('New owner must be an active recruiter');

      const owners = await this.membershipsRepository.findActiveOwners(
        company.id,
        tx,
      );
      const previousMembership =
        await this.membershipsRepository.findByCompanyAndUser(
          company.id,
          target.id,
          tx,
        );
      const expected = new Set(dto.expectedOwnerUserIds);
      if (
        owners.length !== expected.size ||
        owners.some((owner) => !expected.has(owner.user.publicId))
      ) {
        throw new ConflictException(
          'Company ownership changed. Reload and try again.',
        );
      }
      const outgoing = owners.filter((owner) => owner.userId !== target.id);
      if (owners.length > 0 && outgoing.length === 0) {
        throw new BadRequestException('User is already the company owner');
      }
      if (owners.length === 0) {
        if (dto.confirmation !== 'ASSIGN_OWNER')
          throw new BadRequestException('Confirmation must be ASSIGN_OWNER');
        if (dto.previousOwnerAction !== undefined)
          throw new BadRequestException(
            'Previous owner action is not allowed for initial assignment',
          );
      } else {
        if (dto.confirmation !== 'TRANSFER_OWNER')
          throw new BadRequestException('Confirmation must be TRANSFER_OWNER');
        if (
          dto.previousOwnerAction !== 'KEEP_AS_RECRUITER' &&
          dto.previousOwnerAction !== 'REMOVE_COMPANY_ACCESS'
        ) {
          throw new BadRequestException(
            'Previous owner action is required for transfer',
          );
        }
      }

      if (outgoing.length > 0) {
        await this.membershipsRepository.updateOutgoingOwners(
          outgoing.map((owner) => owner.id),
          dto.previousOwnerAction === 'KEEP_AS_RECRUITER' ? 'ACTIVE' : 'LEFT',
          tx,
        );
      }
      const nextMembership = await this.membershipsRepository.upsertActiveOwner(
        {
          companyId: company.id,
          userId: target.id,
          joinedAt: previousMembership?.joinedAt ?? new Date(),
        },
        tx,
      );
      const previousOwnerAction = dto.previousOwnerAction ?? null;
      const auditRecord = await this.auditService.record(
        {
          actorUserId,
          action:
            owners.length === 0
              ? 'ADMIN_COMPANY_OWNER_ASSIGNED'
              : 'ADMIN_COMPANY_OWNER_TRANSFERRED',
          entityType: 'COMPANY',
          entityId: company.publicId,
          metadata: {
            outgoingOwners: outgoing.map((owner) => ({
              userId: owner.user.publicId,
              membershipId: owner.publicId,
              role: owner.role,
              status: owner.status,
            })),
            target: {
              userId: target.publicId,
              membershipId: nextMembership.publicId,
              previousMembership: previousMembership
                ? {
                    id: previousMembership.publicId,
                    role: previousMembership.role,
                    status: previousMembership.status,
                    joinedAt:
                      previousMembership.joinedAt?.toISOString() ?? null,
                  }
                : null,
            },
            previousOwnerAction,
            reason: dto.reason,
          },
        },
        tx,
      );
      const affectedUsers = [
        { userId: target.id.toString(), hasCompanyAccess: true, isOwner: true },
        ...outgoing.map((owner) => ({
          userId: owner.userId.toString(),
          hasCompanyAccess: dto.previousOwnerAction === 'KEEP_AS_RECRUITER',
          isOwner: false,
        })),
      ];
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `company-owner-audit/${auditRecord.id}`,
          type: 'COMPANY_OWNER_CHANGED',
          actorUserId,
          companyId: company.id,
          payload: { affectedUsers },
        },
        tx,
      );
      return {
        id: company.publicId,
        ownerUserId: target.publicId,
        previousOwnerUserIds: outgoing.map((owner) => owner.user.publicId),
        previousOwnerAction,
      };
    });
    // Incoming and outgoing owners may no longer share a company membership,
    // so they are hinted directly; remaining members via the company.
    for (const userId of [result.ownerUserId, ...result.previousOwnerUserIds])
      await this.realtime.userChanged(userId, 'access');
    await this.realtime.companyAccessChanged(result.id);
    return result;
  }

  async listRecruiterRequests(query: AdminRecruiterRequestsQueryDto) {
    const result = await this.adminRepository.listRecruiterRequests(query);
    return {
      items: result.items.map((request) => ({
        id: request.publicId,
        status: request.status,
        revision: request.revision,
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
    const initialRequest =
      await this.adminRepository.findRoleRequestForReviewByPublicId(requestId);
    if (!initialRequest)
      throw new NotFoundException('Recruiter request not found');

    const decided = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: bigint }>>(
        Prisma.sql`SELECT id FROM users WHERE id = ${initialRequest.userId} FOR UPDATE`,
      );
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
      if (request.revision !== dto.expectedRevision)
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: 'RECRUITER_REQUEST_CHANGED',
          message:
            'Recruiter request changed since it was opened. Reload and review it again.',
        });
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
        await this.notificationPublisher?.recordEvent(
          {
            eventKey: `recruiter-request/${request.publicId}/REJECTED`,
            type: 'RECRUITER_ACCESS_DECIDED',
            actorUserId,
            roleRequestId: request.id,
            payload: { status: 'REJECTED' },
          },
          tx,
        );
        return {
          response: {
            id: request.publicId,
            status: 'REJECTED' as const,
            reviewedAt,
            reason: dto.reason,
          },
          userPublicId: request.user.publicId,
          approved: false,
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
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `recruiter-request/${request.publicId}/APPROVED`,
          type: 'RECRUITER_ACCESS_DECIDED',
          actorUserId,
          roleRequestId: request.id,
          companyId: company.id,
          payload: { status: 'APPROVED' },
        },
        tx,
      );
      return {
        response: {
          id: request.publicId,
          status: 'APPROVED' as const,
          reviewedAt,
          reason: dto.reason,
          company: {
            id: company.publicId,
            name: company.name,
            slug: company.slug,
          },
        },
        userPublicId: request.user.publicId,
        approved: true,
      };
    });
    await this.realtime.userChanged(decided.userPublicId, 'account');
    if (decided.approved)
      await this.realtime.userChanged(decided.userPublicId, 'access');
    await this.realtime.adminChanged('recruiter-requests');
    return decided.response;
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
        hasOwner: company.memberships.length > 0,
        createdAt: company.createdAt,
        updatedAt: company.updatedAt,
        deletedAt: company.deletedAt,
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
      deletedAt: company.deletedAt,
      memberships: company.memberships.map((membership) => ({
        id: membership.publicId,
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
  async getNotificationOperations(query: AdminNotificationOperationsQueryDto) {
    const from = query.appliedFrom ? new Date(query.appliedFrom) : undefined;
    const to = query.appliedBefore ? new Date(query.appliedBefore) : undefined;
    if (from !== undefined && Number.isNaN(from.getTime()))
      throw new BadRequestException('appliedFrom must be a valid ISO date');
    if (to !== undefined && Number.isNaN(to.getTime()))
      throw new BadRequestException('appliedBefore must be a valid ISO date');
    if (from && to && from >= to)
      throw new BadRequestException('appliedFrom must precede appliedBefore');

    const config = resolveNotificationsConfig();
    const channels = {
      push: { enabled: config.push.enabled, reason: config.push.reason },
      email: { enabled: config.email.enabled, reason: config.email.reason },
    };

    const result = await this.adminRepository.getNotificationOperations({
      kind: query.kind,
      status: query.status,
      companyId: query.companyId,
      from,
      to,
      page: query.page,
      limit: query.limit,
    });

    return {
      items: result.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        sourceType: item.sourceType,
        sourceId: item.sourceId,
        company: item.company,
        code: item.code,
        status: item.status,
        attempts: item.attempts,
        createdAt: item.createdAt.toISOString(),
        completedAt: item.completedAt ? item.completedAt.toISOString() : null,
        providerAcceptedAt: item.providerAcceptedAt
          ? item.providerAcceptedAt.toISOString()
          : null,
        providerMessageId: item.providerMessageId,
      })),
      pagination: pagination(query.page, query.limit, result.total),
      summary: {
        ...result.summary,
        channels,
      },
    };
  }

  async listApplications(query: AdminApplicationsQueryDto) {
    assertApplicationDateRange(query);
    const now = new Date();
    const result = await this.adminRepository.listApplications(query, now);
    return {
      items: result.items.map((application) => ({
        id: application.publicId,
        source: application.source,
        appliedAt: application.appliedAt,
        stageEnteredAt: application.stageEnteredAt,
        idleDays: application.idleDays,
        withdrawnAt: application.withdrawnAt,
        createdAt: application.createdAt,
        candidateProfile: {
          id: application.candidateProfile.publicId,
          fullName: application.candidateProfile.fullName,
          user: application.candidateProfile.user,
        },
        currentStage: {
          id: application.currentStage.publicId,
          code: application.currentStage.code,
          name: application.currentStage.name,
          isTerminal: application.currentStage.isTerminal,
        },
        job: {
          id: application.job.publicId,
          slug: application.job.slug,
          company: {
            id: application.job.company.publicId,
            name: application.job.company.name,
          },
        },
        jobVersion: {
          id: application.jobVersion.publicId,
          versionNo: application.jobVersion.versionNo,
          title: application.jobVersion.title,
        },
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
      summary: result.summary,
      groups: result.groups,
    };
  }

  async listAiRuns(query: AdminAiRunsQueryDto) {
    const result = await this.adminRepository.listAiRuns(query);
    const recoveries = await this.aiRunRecoveryRepository.findByRuns(
      result.items.map((item) => ({ type: item.type, id: item.sortId })),
    );
    const items = result.items.map(({ sortId, ...item }) => {
      const recovery = recoveries.get(`${item.type}:${sortId}`);
      return {
        ...item,
        recovery: recovery
          ? {
              attempts: recovery.attempts,
              lastErrorCode: recovery.lastErrorCode,
              nextAttemptAt: recovery.nextAttemptAt,
              gaveUpAt: recovery.gaveUpAt,
              gaveUpReason: recovery.gaveUpReason,
            }
          : null,
      };
    });
    return {
      items,
      pagination: pagination(query.page, query.limit, result.total),
    };
  }

  /**
   * Manual override: moves a FAILED run back to PENDING in place and resets its
   * automatic-recovery bookkeeping. The worker reconciler delivers it to the
   * queue within one reconcile interval.
   */
  async retryAiRun(
    actorUserId: bigint,
    type: AiRunRetryType,
    runId: string,
    dto: AdminAiRunRetryDto,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const requeued =
        await this.aiRunRecoveryRepository.requeueFailedByPublicId(
          type,
          runId,
          tx,
        );
      if (requeued === 'NOT_FOUND')
        throw new NotFoundException('AI run not found');
      if (requeued === 'NOT_FAILED')
        throw new ConflictException('Only failed AI runs can be retried');
      await this.auditService.record(
        {
          actorUserId,
          action: 'ADMIN_AI_RUN_RETRIED',
          entityType: 'AI_RUN',
          entityId: runId,
          metadata: {
            runType: type,
            previousErrorCode: requeued.previousErrorCode,
            reason: dto.reason,
          },
        },
        tx,
      );
      return { id: runId, type, status: 'PENDING' as const };
    });
    await this.runRealtime.runChanged(type, runId);
    await this.realtime.adminChanged('ai-runs');
    return result;
  }

  async listAuditEvents(query: AdminAuditEventsQueryDto) {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from !== undefined && Number.isNaN(from.getTime()))
      throw new BadRequestException('from must be a valid ISO date');
    if (to !== undefined && Number.isNaN(to.getTime()))
      throw new BadRequestException('to must be a valid ISO date');
    const result = await this.auditService.list(query.page, query.limit, {
      action: query.action,
      actorId: query.actorId,
      entityType: query.entityType,
      from,
      to,
    });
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

    const result = await this.prisma.$transaction(async (tx) => {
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

      if (
        dto.status === 'DISABLED' &&
        user.status === 'ACTIVE' &&
        user.userRoles.some((item) => item.role.code === 'ADMIN')
      ) {
        await this.adminRepository.lockAdminAvailability(tx);
        if (
          (await this.adminRepository.countActiveAdminsExcluding(
            internalUserId,
            tx,
          )) === 0
        )
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: 'The last active administrator cannot be disabled',
            code: 'LAST_ACTIVE_ADMIN',
          });
      }

      // An account that never verified its email must not skip verification by
      // being re-enabled; it returns to the pending state instead.
      const nextStatus: 'ACTIVE' | 'DISABLED' | 'PENDING_VERIFICATION' =
        dto.status === 'ACTIVE' && !user.emailVerifiedAt
          ? 'PENDING_VERIFICATION'
          : dto.status;
      await this.adminRepository.updateUserStatus(
        internalUserId,
        nextStatus,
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
            nextStatus,
            reason: dto.reason,
            sessionsRevoked,
          },
        },
        tx,
      );

      const orphanedCompanyIds =
        dto.status === 'DISABLED'
          ? await this.adminRepository.findSoleOwnerActiveCompanyPublicIds(
              internalUserId,
              tx,
            )
          : [];

      return {
        id: user.publicId,
        email: user.email,
        status: nextStatus,
        roles: user.userRoles.map((item) => item.role.code),
        sessionsRevoked,
        warnings:
          orphanedCompanyIds.length > 0
            ? [
                {
                  code: 'COMPANY_WITHOUT_OWNER' as const,
                  companyIds: orphanedCompanyIds,
                },
              ]
            : [],
      };
    });
    if (dto.status === 'DISABLED') {
      // Hub closes every live session of the user; pending deliveries were skipped.
      await this.realtime.userChanged(result.id, 'access');
      await this.realtime.adminChanged('notification-operations');
    }
    return result;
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

    const result = await this.prisma.$transaction(async (tx) => {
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
    await this.realtime.companyAccessChanged(result.id);
    return result;
  }

  async changeJobStatus(
    actorUserId: bigint,
    jobId: string,
    dto: AdminJobStatusDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const internalJobId = await this.adminRepository.lockJobByPublicId(
        jobId,
        tx,
      );
      if (!internalJobId) throw new NotFoundException('Job not found');

      const job = await this.adminRepository.findJobOperationalById(
        internalJobId,
        tx,
      );
      if (!job || job.deletedAt) throw new NotFoundException('Job not found');

      if (job.status === 'ARCHIVED') {
        throw new BadRequestException('Archived jobs cannot be modified');
      }

      let nextStatus: string;
      let closedAt: Date | null = job.closedAt;
      let auditAction: string;

      switch (dto.action) {
        case 'SUSPEND':
          if (job.status === 'SUSPENDED') {
            throw new BadRequestException('Job is already suspended');
          }
          nextStatus = 'SUSPENDED';
          auditAction = 'ADMIN_JOB_SUSPENDED';
          break;

        case 'CLOSE':
          if (job.status === 'CLOSED') {
            throw new BadRequestException('Job is already closed');
          }
          nextStatus = 'CLOSED';
          closedAt = new Date();
          auditAction = 'ADMIN_JOB_CLOSED';
          break;

        case 'REINSTATE':
          if (job.status !== 'SUSPENDED' && job.status !== 'CLOSED') {
            throw new BadRequestException(
              'Only suspended or closed jobs can be reinstated',
            );
          }
          if (job.company.status !== 'ACTIVE') {
            throw new BadRequestException(
              'Cannot reinstate job for inactive or suspended company',
            );
          }
          if (job.currentPublishedVersionId !== null) {
            const pinned = await this.adminRepository.findJobVersionDeadline(
              job.currentPublishedVersionId,
              tx,
            );
            if (!pinned) throw new NotFoundException('Job version not found');
            assertApplicationDeadlineOpen(pinned.applicationDeadline);
          }
          nextStatus =
            job.currentPublishedVersionId !== null ? 'PUBLISHED' : 'DRAFT';
          closedAt = null;
          auditAction = 'ADMIN_JOB_REINSTATED';
          break;

        default:
          throw new BadRequestException('Unsupported action');
      }

      await this.adminRepository.updateJobStatus(
        internalJobId,
        nextStatus,
        closedAt,
        tx,
      );

      await this.auditService.record(
        {
          actorUserId,
          action: auditAction,
          entityType: 'JOB',
          entityId: jobId,
          metadata: {
            companyId: job.company.publicId,
            previousStatus: job.status,
            nextStatus,
            action: dto.action,
            reason: dto.reason,
          },
        },
        tx,
      );

      return {
        id: job.publicId,
        companyId: job.company.publicId,
        slug: job.slug,
        status: nextStatus,
        closedAt,
      };
    });
  }
}
