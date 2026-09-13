import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CompanyIndustriesRepository } from '../companies/repositories/company-industries.repository';
import { CompanyMembershipsRepository } from '../companies/repositories/company-memberships.repository';
import { CompaniesRepository } from '../companies/repositories/companies.repository';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

const NOW = new Date('2026-09-12T00:00:00.000Z');
const ADMIN_INTERNAL_ID = 1n;
const USER_INTERNAL_ID = 2n;
const COMPANY_INTERNAL_ID = 3n;

function createService() {
  const getOverview = jest.fn<AdminRepository['getOverview']>();
  const listUsers = jest.fn<AdminRepository['listUsers']>();
  const listRecruiterRequests =
    jest.fn<AdminRepository['listRecruiterRequests']>();
  const listCompanies = jest.fn<AdminRepository['listCompanies']>();
  const findCompanyWithMembers =
    jest.fn<AdminRepository['findCompanyWithMembers']>();
  const listJobs = jest.fn<AdminRepository['listJobs']>();
  const listApplications = jest.fn<AdminRepository['listApplications']>();
  const listAiRuns = jest.fn<AdminRepository['listAiRuns']>();
  const listAuditEvents = jest.fn<AuditService['list']>();
  const recordAuditEvent = jest.fn<AuditService['record']>();
  const lockRoleRequestByPublicId =
    jest.fn<AdminRepository['lockRoleRequestByPublicId']>();
  const findRoleRequestForReview =
    jest.fn<AdminRepository['findRoleRequestForReview']>();
  const lockUserByPublicId = jest.fn<AdminRepository['lockUserByPublicId']>();
  const findUserOperationalById =
    jest.fn<AdminRepository['findUserOperationalById']>();
  const updateUserStatus = jest.fn<AdminRepository['updateUserStatus']>();
  const revokeActiveUserSessions =
    jest.fn<AdminRepository['revokeActiveUserSessions']>();
  const lockCompanyByPublicId =
    jest.fn<AdminRepository['lockCompanyByPublicId']>();
  const findCompanyOperationalById =
    jest.fn<AdminRepository['findCompanyOperationalById']>();
  const updateCompanyStatus = jest.fn<AdminRepository['updateCompanyStatus']>();
  const createCompany = jest.fn<CompaniesRepository['create']>();
  const createMembership = jest.fn<CompanyMembershipsRepository['create']>();
  const replaceIndustries = jest.fn<CompanyIndustriesRepository['replace']>();
  const upsertIndustries = jest.fn<IndustriesRepository['upsertByNames']>();
  const findRole = jest.fn();
  const upsertUserRole = jest.fn();
  const updateRoleRequest = jest.fn();
  const transaction = {
    role: { findUnique: findRole },
    userRole: { upsert: upsertUserRole },
    roleRequest: { update: updateRoleRequest },
  } as unknown as Prisma.TransactionClient;
  const $transaction = jest.fn(
    async (callback: (tx: Prisma.TransactionClient) => unknown) =>
      callback(transaction),
  );
  const repository = {
    getOverview,
    listUsers,
    listRecruiterRequests,
    listCompanies,
    findCompanyWithMembers,
    listJobs,
    listApplications,
    listAiRuns,
    lockRoleRequestByPublicId,
    findRoleRequestForReview,
    lockUserByPublicId,
    findUserOperationalById,
    updateUserStatus,
    revokeActiveUserSessions,
    lockCompanyByPublicId,
    findCompanyOperationalById,
    updateCompanyStatus,
  } as unknown as AdminRepository;
  return {
    service: new AdminService(
      repository,
      {
        list: listAuditEvents,
        record: recordAuditEvent,
      } as unknown as AuditService,
      { $transaction } as unknown as PrismaService,
      { create: createCompany } as unknown as CompaniesRepository,
      { create: createMembership } as unknown as CompanyMembershipsRepository,
      { replace: replaceIndustries } as unknown as CompanyIndustriesRepository,
      { upsertByNames: upsertIndustries } as unknown as IndustriesRepository,
    ),
    mocks: {
      getOverview,
      listUsers,
      listRecruiterRequests,
      listCompanies,
      findCompanyWithMembers,
      listJobs,
      listApplications,
      listAiRuns,
      listAuditEvents,
      recordAuditEvent,
      lockRoleRequestByPublicId,
      findRoleRequestForReview,
      lockUserByPublicId,
      findUserOperationalById,
      updateUserStatus,
      revokeActiveUserSessions,
      lockCompanyByPublicId,
      findCompanyOperationalById,
      updateCompanyStatus,
      createCompany,
      createMembership,
      replaceIndustries,
      upsertIndustries,
      findRole,
      upsertUserRole,
      updateRoleRequest,
      $transaction,
      transaction,
    },
  };
}

describe('AdminService', () => {
  it('returns operational overview counts', async () => {
    const { service, mocks } = createService();
    mocks.getOverview.mockResolvedValue({
      users: [{ status: 'ACTIVE', _count: { _all: 3 } }],
      companies: [{ status: 'ACTIVE', _count: { _all: 2 } }],
      jobs: [{ status: 'PUBLISHED', _count: { _all: 4 } }],
      applications: 7,
      pipelines: 5,
      failedResumeParses: 1,
      failedJobRuns: 2,
      failedMatchRuns: 3,
    });
    await expect(service.getOverview()).resolves.toEqual(
      expect.objectContaining({
        applications: 7,
        activePipelines: 5,
        failedAiRuns: {
          resumeParse: 1,
          jobIntelligence: 2,
          applicationMatch: 3,
          total: 6,
        },
      }),
    );
  });

  it('maps users without password or session material', async () => {
    const { service, mocks } = createService();
    mocks.listUsers.mockResolvedValue({
      items: [
        {
          id: USER_INTERNAL_ID,
          publicId: 'user-1',
          email: 'admin@example.com',
          status: 'ACTIVE',
          emailVerifiedAt: NOW,
          lastLoginAt: NOW,
          createdAt: NOW,
          deletedAt: null,
          userRoles: [{ role: { code: 'ADMIN' } }],
        },
      ],
      total: 1,
    });
    const result = await service.listUsers({ page: 1, limit: 20 });
    expect(result.items[0]).toEqual(
      expect.objectContaining({ id: 'user-1', roles: ['ADMIN'] }),
    );
    expect(result.items[0]).not.toHaveProperty('passwordHash');
    expect(result.pagination.total).toBe(1);
  });

  it('maps recruiter requests without exposing internal ids', async () => {
    const { service, mocks } = createService();
    mocks.listRecruiterRequests.mockResolvedValue({
      items: [
        {
          id: 10n,
          publicId: 'request-1',
          status: 'PENDING',
          requestData: {
            company: {
              name: 'Acme',
              description: 'Hiring company',
              websiteUrl: 'https://example.com',
              headquartersAddress: 'Hanoi',
              companySizeMin: 10,
              companySizeMax: 50,
              industries: ['Software'],
            },
          },
          reviewedAt: null,
          decisionReason: null,
          createdAt: NOW,
          updatedAt: NOW,
          user: {
            id: USER_INTERNAL_ID,
            publicId: 'user-1',
            email: 'candidate@example.com',
            status: 'ACTIVE',
            emailVerifiedAt: NOW,
          },
          reviewedBy: null,
          company: null,
        },
      ],
      total: 1,
    });

    const result = await service.listRecruiterRequests({
      page: 1,
      limit: 20,
      status: 'PENDING',
    });
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'request-1',
        company: expect.objectContaining({
          name: 'Acme',
          industries: ['Software'],
        }),
        requester: expect.objectContaining({
          id: 'user-1',
          email: 'candidate@example.com',
        }),
      }),
    );
    expect(result.items[0]).not.toHaveProperty('userId');
  });

  it('approves recruiter access atomically with company ownership, role, and audit', async () => {
    const { service, mocks } = createService();
    mocks.lockRoleRequestByPublicId.mockResolvedValue(10n);
    mocks.findRoleRequestForReview.mockResolvedValue({
      id: 10n,
      publicId: 'request-1',
      userId: USER_INTERNAL_ID,
      roleCode: 'RECRUITER',
      status: 'PENDING',
      requestData: {
        company: {
          name: 'Acme',
          description: 'Hiring company',
          websiteUrl: 'https://example.com',
          headquartersAddress: 'Hanoi',
          companySizeMin: 10,
          companySizeMax: 50,
          industries: ['Software', 'AI'],
        },
      },
      user: {
        publicId: 'user-1',
        email: 'candidate@example.com',
        status: 'ACTIVE',
        emailVerifiedAt: NOW,
      },
    });
    mocks.createCompany.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      publicId: 'company-1',
      name: 'Acme',
      slug: 'acme-request-1',
    } as never);
    mocks.createMembership.mockResolvedValue({} as never);
    mocks.upsertIndustries.mockResolvedValue([
      { id: 20n },
      { id: 21n },
    ] as never);
    mocks.replaceIndustries.mockResolvedValue({ count: 2 });
    mocks.findRole.mockResolvedValue({ id: 30n, code: 'RECRUITER' });
    mocks.upsertUserRole.mockResolvedValue({});
    mocks.updateRoleRequest.mockResolvedValue({});
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    const result = await service.decideRecruiterRequest(
      ADMIN_INTERNAL_ID,
      'request-1',
      {
        decision: 'APPROVED',
        confirmation: 'APPROVE',
        reason: 'Verified company details',
      },
    );

    expect(mocks.createCompany).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Acme',
        slug: 'acme-request-1',
        createdByUserId: USER_INTERNAL_ID,
      }),
      mocks.transaction,
    );
    expect(mocks.createMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_INTERNAL_ID,
        userId: USER_INTERNAL_ID,
        role: 'OWNER',
        status: 'ACTIVE',
      }),
      mocks.transaction,
    );
    expect(mocks.upsertUserRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_roleId: { userId: USER_INTERNAL_ID, roleId: 30n } },
      }),
    );
    expect(mocks.updateRoleRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10n },
        data: expect.objectContaining({
          status: 'APPROVED',
          companyId: COMPANY_INTERNAL_ID,
        }),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: ADMIN_INTERNAL_ID,
        action: 'ADMIN_RECRUITER_REQUEST_APPROVED',
        entityType: 'ROLE_REQUEST',
        entityId: 'request-1',
      }),
      mocks.transaction,
    );
    expect(result).toEqual(
      expect.objectContaining({
        status: 'APPROVED',
        company: expect.objectContaining({ id: 'company-1' }),
      }),
    );
  });

  it('rejects recruiter access without creating company or role side effects', async () => {
    const { service, mocks } = createService();
    mocks.lockRoleRequestByPublicId.mockResolvedValue(10n);
    mocks.findRoleRequestForReview.mockResolvedValue({
      id: 10n,
      publicId: 'request-1',
      userId: USER_INTERNAL_ID,
      roleCode: 'RECRUITER',
      status: 'PENDING',
      requestData: {
        company: {
          name: 'Acme',
          description: 'Hiring company',
          websiteUrl: 'https://example.com',
          headquartersAddress: 'Hanoi',
          companySizeMin: 10,
          companySizeMax: 50,
          industries: ['Software'],
        },
      },
      user: {
        publicId: 'user-1',
        email: 'candidate@example.com',
        status: 'ACTIVE',
        emailVerifiedAt: NOW,
      },
    });
    mocks.updateRoleRequest.mockResolvedValue({});
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    await expect(
      service.decideRecruiterRequest(ADMIN_INTERNAL_ID, 'request-1', {
        decision: 'REJECTED',
        confirmation: 'REJECT',
        reason: 'Company details could not be verified',
      }),
    ).resolves.toEqual(expect.objectContaining({ status: 'REJECTED' }));
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(mocks.createMembership).not.toHaveBeenCalled();
    expect(mocks.upsertUserRole).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_RECRUITER_REQUEST_REJECTED' }),
      mocks.transaction,
    );
  });

  it('blocks duplicate recruiter approval before any side effect', async () => {
    const { service, mocks } = createService();
    mocks.lockRoleRequestByPublicId.mockResolvedValue(10n);
    mocks.findRoleRequestForReview.mockResolvedValue({
      id: 10n,
      publicId: 'request-1',
      userId: USER_INTERNAL_ID,
      roleCode: 'RECRUITER',
      status: 'APPROVED',
      requestData: {},
      user: {
        publicId: 'user-1',
        email: 'candidate@example.com',
        status: 'ACTIVE',
        emailVerifiedAt: NOW,
      },
    });

    await expect(
      service.decideRecruiterRequest(ADMIN_INTERNAL_ID, 'request-1', {
        decision: 'APPROVED',
        confirmation: 'APPROVE',
        reason: 'Repeated request',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(mocks.createMembership).not.toHaveBeenCalled();
    expect(mocks.updateRoleRequest).not.toHaveBeenCalled();
  });

  it('maps jobs without job description payloads', async () => {
    const { service, mocks } = createService();
    mocks.listJobs.mockResolvedValue({
      items: [
        {
          id: 10n,
          publicId: 'job-1',
          slug: 'backend-engineer',
          status: 'PUBLISHED',
          firstPublishedAt: NOW,
          closedAt: null,
          createdAt: NOW,
          company: {
            id: COMPANY_INTERNAL_ID,
            publicId: 'company-1',
            name: 'Acme',
            slug: 'acme',
          },
          job_versions_jobs_current_published_version_id_idTojob_versions: {
            id: 11n,
            publicId: 'version-1',
            versionNo: 1,
            title: 'Backend Engineer',
            publishedAt: NOW,
          },
          _count: { applications: 4 },
        },
      ],
      total: 1,
    });
    const result = await service.listJobs({ page: 1, limit: 20 });
    expect(result.items[0]).toEqual(
      expect.objectContaining({ applicationCount: 4 }),
    );
    expect(result.items[0]).not.toHaveProperty('description');
  });

  it('returns company member operational metadata without profile details', async () => {
    const { service, mocks } = createService();
    mocks.findCompanyWithMembers.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      publicId: 'company-1',
      name: 'Acme',
      slug: 'acme',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
      memberships: [
        {
          id: 4n,
          role: 'OWNER',
          status: 'ACTIVE',
          joinedAt: NOW,
          createdAt: NOW,
          user: {
            id: USER_INTERNAL_ID,
            publicId: 'user-1',
            email: 'owner@example.com',
            status: 'ACTIVE',
            lastLoginAt: NOW,
          },
        },
      ],
    });
    const result = await service.getCompany('company-1');
    expect(result.memberships[0]?.user).toEqual(
      expect.objectContaining({ email: 'owner@example.com' }),
    );
    expect(result.memberships[0]?.user).not.toHaveProperty('passwordHash');
  });

  it('returns paginated audit events from the audit service', async () => {
    const { service, mocks } = createService();
    mocks.listAuditEvents.mockResolvedValue({
      items: [
        {
          id: 5n,
          action: 'ADMIN_USER_DISABLED',
          entityType: 'USER',
          entityId: 'user-1',
          requestId: 'req-1',
          metadata: { reason: 'support-request' },
          createdAt: NOW,
          actor: {
            id: ADMIN_INTERNAL_ID,
            publicId: 'admin-1',
            email: 'admin@example.com',
          },
        },
      ],
      total: 1,
    });

    const result = await service.listAuditEvents({ page: 1, limit: 20 });
    expect(mocks.listAuditEvents).toHaveBeenCalledWith(1, 20);
    expect(result.pagination.total).toBe(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({ action: 'ADMIN_USER_DISABLED' }),
    );
  });

  it('disables an account, revokes sessions, and audits atomically', async () => {
    const { service, mocks } = createService();
    mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
    mocks.findUserOperationalById.mockResolvedValue({
      id: USER_INTERNAL_ID,
      publicId: 'user-1',
      email: 'user@example.com',
      status: 'ACTIVE',
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    });
    mocks.updateUserStatus.mockResolvedValue({} as never);
    mocks.revokeActiveUserSessions.mockResolvedValue(2);
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    const result = await service.changeUserStatus(
      ADMIN_INTERNAL_ID,
      'admin-1',
      'user-1',
      {
        status: 'DISABLED',
        confirmation: 'DISABLE',
        reason: 'support request',
      },
    );

    expect(mocks.updateUserStatus).toHaveBeenCalledWith(
      USER_INTERNAL_ID,
      'DISABLED',
      mocks.transaction,
    );
    expect(mocks.revokeActiveUserSessions).toHaveBeenCalledWith(
      USER_INTERNAL_ID,
      expect.any(Date),
      mocks.transaction,
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: ADMIN_INTERNAL_ID,
        action: 'ADMIN_USER_DISABLED',
        entityType: 'USER',
        entityId: 'user-1',
        metadata: expect.objectContaining({ sessionsRevoked: 2 }),
      }),
      mocks.transaction,
    );
    expect(result).toEqual(
      expect.objectContaining({ status: 'DISABLED', sessionsRevoked: 2 }),
    );
  });

  it('rejects changing the current admin account', async () => {
    const { service, mocks } = createService();

    await expect(
      service.changeUserStatus(ADMIN_INTERNAL_ID, 'admin-1', 'admin-1', {
        status: 'DISABLED',
        confirmation: 'DISABLE',
        reason: 'test',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a status change without matching confirmation', async () => {
    const { service, mocks } = createService();

    await expect(
      service.changeUserStatus(ADMIN_INTERNAL_ID, 'admin-1', 'user-1', {
        status: 'ACTIVE',
        confirmation: 'DISABLE',
        reason: 'restore access',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.$transaction).not.toHaveBeenCalled();
  });

  it('suspends a company and audits the state change atomically', async () => {
    const { service, mocks } = createService();
    mocks.lockCompanyByPublicId.mockResolvedValue(COMPANY_INTERNAL_ID);
    mocks.findCompanyOperationalById.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      publicId: 'company-1',
      name: 'Acme',
      slug: 'acme',
      status: 'ACTIVE',
      deletedAt: null,
    });
    mocks.updateCompanyStatus.mockResolvedValue({} as never);
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    const result = await service.changeCompanyStatus(
      ADMIN_INTERNAL_ID,
      'company-1',
      {
        status: 'SUSPENDED',
        confirmation: 'SUSPEND',
        reason: 'operational review',
      },
    );

    expect(mocks.updateCompanyStatus).toHaveBeenCalledWith(
      COMPANY_INTERNAL_ID,
      'SUSPENDED',
      mocks.transaction,
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: ADMIN_INTERNAL_ID,
        action: 'ADMIN_COMPANY_SUSPENDED',
        entityType: 'COMPANY',
        entityId: 'company-1',
        metadata: expect.objectContaining({ reason: 'operational review' }),
      }),
      mocks.transaction,
    );
    expect(result).toEqual(
      expect.objectContaining({ id: 'company-1', status: 'SUSPENDED' }),
    );
  });

  it('rejects reactivating an archived company', async () => {
    const { service, mocks } = createService();
    mocks.lockCompanyByPublicId.mockResolvedValue(COMPANY_INTERNAL_ID);
    mocks.findCompanyOperationalById.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      publicId: 'company-1',
      name: 'Acme',
      slug: 'acme',
      status: 'ARCHIVED',
      deletedAt: null,
    });

    await expect(
      service.changeCompanyStatus(ADMIN_INTERNAL_ID, 'company-1', {
        status: 'ACTIVE',
        confirmation: 'REACTIVATE',
        reason: 'restore access',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.updateCompanyStatus).not.toHaveBeenCalled();
  });
});
