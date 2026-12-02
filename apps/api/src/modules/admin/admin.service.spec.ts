import { describe, expect, it, jest } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AiRunRecoveryRepository } from '../ai-run-recovery/ai-run-recovery.repository';
import type { AiRunRealtimeNotifier } from '../ai-run-recovery/ai-run-realtime.notifier';
import { AuditService } from '../audit/audit.service';
import { CompanyIndustriesRepository } from '../companies/repositories/company-industries.repository';
import {
  CompanyMembershipsRepository,
  type ActiveCompanyOwner,
} from '../companies/repositories/company-memberships.repository';
import { CompaniesRepository } from '../companies/repositories/companies.repository';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';
import type { AdminCompanyOwnerDto } from './admin.dto';
import { AdminApplicationsQueryDto } from './admin.dto';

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
  const findByRuns = jest.fn<AiRunRecoveryRepository['findByRuns']>(
    async () => new Map(),
  );
  const requeueFailedByPublicId =
    jest.fn<AiRunRecoveryRepository['requeueFailedByPublicId']>();
  const listAuditEvents = jest.fn<AuditService['list']>();
  const recordAuditEvent = jest.fn<AuditService['record']>();
  const lockRoleRequestByPublicId =
    jest.fn<AdminRepository['lockRoleRequestByPublicId']>();
  const findRoleRequestForReview =
    jest.fn<AdminRepository['findRoleRequestForReview']>();
  const lockUserByPublicId = jest.fn<AdminRepository['lockUserByPublicId']>();
  const findUserOperationalById =
    jest.fn<AdminRepository['findUserOperationalById']>();
  const lockAdminAvailability =
    jest.fn<AdminRepository['lockAdminAvailability']>();
  const countActiveAdminsExcluding =
    jest.fn<AdminRepository['countActiveAdminsExcluding']>();
  const findSoleOwnerActiveCompanyPublicIds = jest
    .fn<AdminRepository['findSoleOwnerActiveCompanyPublicIds']>()
    .mockResolvedValue([]);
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
  const listEligibleRecruiters =
    jest.fn<AdminRepository['listEligibleRecruiters']>();
  const findEligibleRecruiterById =
    jest.fn<AdminRepository['findEligibleRecruiterById']>();
  const findActiveOwners =
    jest.fn<CompanyMembershipsRepository['findActiveOwners']>();
  const findByCompanyAndUser =
    jest.fn<CompanyMembershipsRepository['findByCompanyAndUser']>();
  const updateOutgoingOwners =
    jest.fn<CompanyMembershipsRepository['updateOutgoingOwners']>();
  const upsertActiveOwner =
    jest.fn<CompanyMembershipsRepository['upsertActiveOwner']>();
  const findRole = jest.fn();
  const upsertUserRole = jest.fn();
  const updateRoleRequest = jest.fn();
  const transaction = {
    $queryRaw: jest.fn(async () => [{ id: 1n }]),
    role: { findUnique: findRole },
    userRole: { upsert: upsertUserRole },
    roleRequest: { update: updateRoleRequest },
  } as unknown as Prisma.TransactionClient;
  const realtime = {
    userChanged: jest.fn(async () => undefined),
    adminChanged: jest.fn(async () => undefined),
    companyAccessChanged: jest.fn(async () => undefined),
  };
  const runRealtime = { runChanged: jest.fn(async () => undefined) };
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
    findRoleRequestForReviewByPublicId: findRoleRequestForReview,
    lockUserByPublicId,
    findUserOperationalById,
    lockAdminAvailability,
    countActiveAdminsExcluding,
    updateUserStatus,
    findSoleOwnerActiveCompanyPublicIds,
    revokeActiveUserSessions,
    lockCompanyByPublicId,
    findCompanyOperationalById,
    updateCompanyStatus,
    listEligibleRecruiters,
    findEligibleRecruiterById,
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
      {
        create: createMembership,
        findActiveOwners,
        findByCompanyAndUser,
        updateOutgoingOwners,
        upsertActiveOwner,
      } as unknown as CompanyMembershipsRepository,
      { replace: replaceIndustries } as unknown as CompanyIndustriesRepository,
      { upsertByNames: upsertIndustries } as unknown as IndustriesRepository,
      {
        findByRuns,
        requeueFailedByPublicId,
      } as unknown as AiRunRecoveryRepository,
      runRealtime as unknown as AiRunRealtimeNotifier,
      realtime as unknown as DomainRealtimePublisher,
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
      findByRuns,
      requeueFailedByPublicId,
      listAuditEvents,
      recordAuditEvent,
      lockRoleRequestByPublicId,
      findRoleRequestForReview,
      lockUserByPublicId,
      findUserOperationalById,
      lockAdminAvailability,
      countActiveAdminsExcluding,
      updateUserStatus,
      findSoleOwnerActiveCompanyPublicIds,
      revokeActiveUserSessions,
      realtime,
      runRealtime,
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
      listEligibleRecruiters,
      findEligibleRecruiterById,
      findActiveOwners,
      findByCompanyAndUser,
      updateOutgoingOwners,
      upsertActiveOwner,
      $transaction,
      transaction,
    },
  };
}

describe('AdminService', () => {
  it('attaches recovery bookkeeping to AI runs and strips internal ids', async () => {
    const { service, mocks } = createService();
    mocks.listAiRuns.mockResolvedValue({
      items: [
        { type: 'RESUME_PARSE', id: 'pub000000001', sortId: 7n },
        { type: 'JOB_INTELLIGENCE', id: 'pub000000002', sortId: 8n },
      ],
      total: 2,
    } as never);
    mocks.findByRuns.mockResolvedValue(
      new Map([
        [
          'RESUME_PARSE:7',
          {
            attempts: 2,
            lastErrorCode: 'AI_TIMEOUT',
            nextAttemptAt: null,
            gaveUpAt: NOW,
            gaveUpReason: 'MAX_ATTEMPTS',
          },
        ],
      ]) as never,
    );
    const result = await service.listAiRuns({ page: 1, limit: 20 } as never);
    expect(result.items[0]).toEqual({
      type: 'RESUME_PARSE',
      id: 'pub000000001',
      recovery: {
        attempts: 2,
        lastErrorCode: 'AI_TIMEOUT',
        nextAttemptAt: null,
        gaveUpAt: NOW,
        gaveUpReason: 'MAX_ATTEMPTS',
      },
    });
    expect(result.items[1]).toEqual({
      type: 'JOB_INTELLIGENCE',
      id: 'pub000000002',
      recovery: null,
    });
  });

  it('retries a failed AI run and audits in the same transaction', async () => {
    const { service, mocks } = createService();
    mocks.requeueFailedByPublicId.mockResolvedValue({
      id: 7n,
      previousErrorCode: 'AI_TIMEOUT',
    });
    const result = await service.retryAiRun(
      ADMIN_INTERNAL_ID,
      'RESUME_PARSE',
      'pub000000001',
      { reason: 'AI back up' },
    );
    expect(result).toEqual({
      id: 'pub000000001',
      type: 'RESUME_PARSE',
      status: 'PENDING',
    });
    const txArg = mocks.requeueFailedByPublicId.mock.calls[0]![2];
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: ADMIN_INTERNAL_ID,
        action: 'ADMIN_AI_RUN_RETRIED',
        entityType: 'AI_RUN',
        entityId: 'pub000000001',
        metadata: {
          runType: 'RESUME_PARSE',
          previousErrorCode: 'AI_TIMEOUT',
          reason: 'AI back up',
        },
      }),
      txArg,
    );
  });

  it('hints the retried run and the admin stream only after the retry commits', async () => {
    const { service, mocks } = createService();
    mocks.requeueFailedByPublicId.mockResolvedValue({
      id: 7n,
      previousErrorCode: 'AI_TIMEOUT',
    });
    mocks.recordAuditEvent.mockImplementation(async () => {
      expect(mocks.runRealtime.runChanged).not.toHaveBeenCalled();
      return {} as never;
    });
    await service.retryAiRun(1n, 'JOB_INTELLIGENCE', 'pub000000001', {
      reason: 'AI back up',
    });
    expect(mocks.runRealtime.runChanged).toHaveBeenCalledWith(
      'JOB_INTELLIGENCE',
      'pub000000001',
    );
    expect(mocks.realtime.adminChanged).toHaveBeenCalledWith('ai-runs');
  });

  it('publishes nothing when the retry is rejected or its transaction rolls back', async () => {
    const { service, mocks } = createService();
    mocks.requeueFailedByPublicId.mockResolvedValueOnce('NOT_FAILED');
    await expect(
      service.retryAiRun(1n, 'RESUME_PARSE', 'pub000000001', { reason: 'abc' }),
    ).rejects.toBeInstanceOf(ConflictException);
    mocks.$transaction.mockRejectedValueOnce(new Error('rollback'));
    await expect(
      service.retryAiRun(1n, 'RESUME_PARSE', 'pub000000001', { reason: 'abc' }),
    ).rejects.toThrow('rollback');
    expect(mocks.runRealtime.runChanged).not.toHaveBeenCalled();
    expect(mocks.realtime.adminChanged).not.toHaveBeenCalled();
  });

  it('rejects retry of missing or non-failed AI runs without auditing', async () => {
    const { service, mocks } = createService();
    mocks.requeueFailedByPublicId.mockResolvedValueOnce('NOT_FOUND');
    await expect(
      service.retryAiRun(1n, 'RESUME_PARSE', 'pub000000001', { reason: 'abc' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    mocks.requeueFailedByPublicId.mockResolvedValueOnce('NOT_FAILED');
    await expect(
      service.retryAiRun(1n, 'RESUME_PARSE', 'pub000000001', { reason: 'abc' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('returns canonical application facets, history age and public diagnostic references', async () => {
    const { service, mocks } = createService();
    const query = Object.assign(new AdminApplicationsQueryDto(), {
      page: 2,
      limit: 20,
    });
    const summary = { all: 45, applied: 15, inProgress: 20, stale: 12 };
    const groups = {
      companies: [{ id: 'Company00001', name: 'Company', count: 45 }],
      jobs: [
        {
          id: 'Job000000001',
          title: 'Engineer',
          companyId: 'Company00001',
          count: 45,
        },
      ],
      stages: [{ code: 'APPLIED', count: 15 }],
    };
    mocks.listApplications.mockResolvedValue({
      items: [
        {
          id: 1n,
          publicId: 'Apply0000001',
          source: 'DIRECT',
          appliedAt: NOW,
          stageEnteredAt: NOW,
          idleDays: 7,
          withdrawnAt: null,
          createdAt: NOW,
          candidateProfile: {
            id: 2n,
            publicId: 'Profile00001',
            fullName: 'Candidate',
            user: { email: 'candidate@example.test' },
          },
          currentStage: {
            publicId: 'Stage0000001',
            code: 'APPLIED',
            name: 'Applied',
            isTerminal: false,
          },
          job: {
            id: 3n,
            publicId: 'Job000000001',
            slug: 'engineer',
            company: { publicId: 'Company00001', name: 'Company' },
          },
          jobVersion: {
            publicId: 'Version00001',
            versionNo: 1,
            title: 'Engineer',
          },
          currentMatchRun: null,
        },
      ],
      total: 45,
      summary,
      groups,
    });
    const result = await service.listApplications(query);
    expect(mocks.listApplications).toHaveBeenCalledWith(
      query,
      expect.any(Date),
    );
    expect(result).toMatchObject({
      pagination: { page: 2, limit: 20, total: 45, totalPages: 3 },
      summary,
      groups,
      items: [
        {
          id: 'Apply0000001',
          stageEnteredAt: NOW,
          idleDays: 7,
          currentStage: { id: 'Stage0000001' },
          jobVersion: { id: 'Version00001' },
        },
      ],
    });
    expect(result.items[0].currentStage).not.toHaveProperty('publicId');
    expect(result.items[0].jobVersion).not.toHaveProperty('publicId');
    expect(result.items[0]).not.toHaveProperty('updatedAt');
  });

  it.each([
    {
      appliedFrom: '2026-11-14T00:00:00Z',
      appliedBefore: '2026-11-14T00:00:00Z',
    },
    {
      appliedFrom: '2026-11-15T00:00:00Z',
      appliedBefore: '2026-11-14T00:00:00Z',
    },
    { appliedFrom: '2026-11-14' },
  ])(
    'rejects invalid application instant range before querying %j',
    async (filters) => {
      const { service, mocks } = createService();
      await expect(
        service.listApplications(
          Object.assign(new AdminApplicationsQueryDto(), filters),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mocks.listApplications).not.toHaveBeenCalled();
    },
  );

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
      failedRecommendationRuns: 4,
    });
    await expect(service.getOverview()).resolves.toEqual(
      expect.objectContaining({
        applications: 7,
        activePipelines: 5,
        failedAiRuns: {
          resumeParse: 1,
          jobIntelligence: 2,
          applicationMatch: 3,
          recommendation: 4,
          total: 10,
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
          revision: 3,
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
        revision: 3,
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
      revision: 4,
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
        expectedRevision: 4,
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
    expect(mocks.realtime.userChanged.mock.calls).toEqual([
      ['user-1', 'account'],
      ['user-1', 'access'],
    ]);
    expect(mocks.realtime.adminChanged).toHaveBeenCalledWith(
      'recruiter-requests',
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
      revision: 4,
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
        expectedRevision: 4,
      }),
    ).resolves.toEqual(expect.objectContaining({ status: 'REJECTED' }));
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(mocks.createMembership).not.toHaveBeenCalled();
    expect(mocks.upsertUserRole).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_RECRUITER_REQUEST_REJECTED' }),
      mocks.transaction,
    );
    expect(mocks.realtime.userChanged.mock.calls).toEqual([
      ['user-1', 'account'],
    ]);
    expect(mocks.realtime.adminChanged).toHaveBeenCalledWith(
      'recruiter-requests',
    );
  });

  it('rejects a decision for a revision the admin did not review before any side effect', async () => {
    const { service, mocks } = createService();
    mocks.lockRoleRequestByPublicId.mockResolvedValue(10n);
    mocks.findRoleRequestForReview.mockResolvedValue({
      id: 10n,
      publicId: 'request-1',
      userId: USER_INTERNAL_ID,
      roleCode: 'RECRUITER',
      status: 'PENDING',
      revision: 5,
      requestData: {
        company: {
          name: 'Acme Changed',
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

    await expect(
      service.decideRecruiterRequest(ADMIN_INTERNAL_ID, 'request-1', {
        decision: 'APPROVED',
        confirmation: 'APPROVE',
        reason: 'Looks fine to me',
        expectedRevision: 4,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'RECRUITER_REQUEST_CHANGED' },
    });
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(mocks.createMembership).not.toHaveBeenCalled();
    expect(mocks.upsertUserRole).not.toHaveBeenCalled();
    expect(mocks.updateRoleRequest).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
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
      revision: 4,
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
        expectedRevision: 4,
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
      deletedAt: null,
      memberships: [
        {
          publicId: 'Membership01',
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
    expect(result.deletedAt).toBeNull();
    expect(result.memberships[0]?.id).toBe('Membership01');
    expect(result.memberships[0]).not.toHaveProperty('publicId');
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
    expect(mocks.listAuditEvents).toHaveBeenCalledWith(
      1,
      20,
      expect.objectContaining({
        action: undefined,
        actorId: undefined,
        entityType: undefined,
      }),
    );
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
    expect(mocks.realtime.userChanged).toHaveBeenCalledWith('user-1', 'access');
    expect(mocks.realtime.adminChanged).toHaveBeenCalledWith(
      'notification-operations',
    );
  });

  it.each([
    ['an unverified account', null, 'PENDING_VERIFICATION'],
    ['a verified account', NOW, 'ACTIVE'],
  ] as const)(
    'enabling %s writes and reports the actual status',
    async (_name, emailVerifiedAt, expectedStatus) => {
      const { service, mocks } = createService();
      mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
      mocks.findUserOperationalById.mockResolvedValue({
        id: USER_INTERNAL_ID,
        publicId: 'user-1',
        email: 'user@example.com',
        status: 'DISABLED',
        emailVerifiedAt,
        userRoles: [{ role: { code: 'CANDIDATE' } }],
      });
      mocks.updateUserStatus.mockResolvedValue({} as never);
      mocks.recordAuditEvent.mockResolvedValue({} as never);

      const result = await service.changeUserStatus(
        ADMIN_INTERNAL_ID,
        'admin-1',
        'user-1',
        {
          status: 'ACTIVE',
          confirmation: 'ENABLE',
          reason: 'restore access',
        },
      );

      expect(mocks.updateUserStatus).toHaveBeenCalledWith(
        USER_INTERNAL_ID,
        expectedStatus,
        mocks.transaction,
      );
      expect(result.status).toBe(expectedStatus);
      expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ADMIN_USER_ENABLED',
          metadata: expect.objectContaining({
            previousStatus: 'DISABLED',
            nextStatus: expectedStatus,
          }),
        }),
        mocks.transaction,
      );
    },
  );

  it('warns without blocking when disabling the sole owner of active companies', async () => {
    const { service, mocks } = createService();
    mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
    mocks.findUserOperationalById.mockResolvedValue({
      id: USER_INTERNAL_ID,
      publicId: 'user-1',
      email: 'owner@example.com',
      status: 'ACTIVE',
      emailVerifiedAt: NOW,
      userRoles: [{ role: { code: 'RECRUITER' } }],
    });
    mocks.findSoleOwnerActiveCompanyPublicIds.mockResolvedValue([
      'company-1',
      'company-2',
    ]);
    mocks.updateUserStatus.mockResolvedValue({} as never);
    mocks.revokeActiveUserSessions.mockResolvedValue(0);
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    const result = await service.changeUserStatus(
      ADMIN_INTERNAL_ID,
      'admin-1',
      'user-1',
      { status: 'DISABLED', confirmation: 'DISABLE', reason: 'offboarding' },
    );

    expect(mocks.findSoleOwnerActiveCompanyPublicIds).toHaveBeenCalledWith(
      USER_INTERNAL_ID,
      mocks.transaction,
    );
    expect(result.status).toBe('DISABLED');
    expect(result.warnings).toEqual([
      {
        code: 'COMPANY_WITHOUT_OWNER',
        companyIds: ['company-1', 'company-2'],
      },
    ]);
  });

  it('does not look up owned companies when enabling a user', async () => {
    const { service, mocks } = createService();
    mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
    mocks.findUserOperationalById.mockResolvedValue({
      id: USER_INTERNAL_ID,
      publicId: 'user-1',
      email: 'user@example.com',
      status: 'DISABLED',
      emailVerifiedAt: NOW,
      userRoles: [{ role: { code: 'RECRUITER' } }],
    });
    mocks.updateUserStatus.mockResolvedValue({} as never);
    mocks.recordAuditEvent.mockResolvedValue({} as never);

    const result = await service.changeUserStatus(
      ADMIN_INTERNAL_ID,
      'admin-1',
      'user-1',
      { status: 'ACTIVE', confirmation: 'ENABLE', reason: 'restore access' },
    );

    expect(mocks.findSoleOwnerActiveCompanyPublicIds).not.toHaveBeenCalled();
    expect(result.warnings).toEqual([]);
  });

  describe('last active administrator', () => {
    const disableAdmin = (
      mocks: ReturnType<typeof createService>['mocks'],
      service: ReturnType<typeof createService>['service'],
      otherActiveAdmins: number,
      status: 'ACTIVE' | 'DISABLED' = 'ACTIVE',
    ) => {
      mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
      mocks.findUserOperationalById.mockResolvedValue({
        id: USER_INTERNAL_ID,
        publicId: 'admin-2',
        email: 'admin2@example.com',
        status,
        emailVerifiedAt: NOW,
        userRoles: [{ role: { code: 'ADMIN' } }],
      });
      mocks.countActiveAdminsExcluding.mockResolvedValue(otherActiveAdmins);
      mocks.updateUserStatus.mockResolvedValue({} as never);
      mocks.revokeActiveUserSessions.mockResolvedValue(0);
      mocks.recordAuditEvent.mockResolvedValue({} as never);
      return service.changeUserStatus(ADMIN_INTERNAL_ID, 'admin-1', 'admin-2', {
        status: 'DISABLED',
        confirmation: 'DISABLE',
        reason: 'offboarding',
      });
    };

    it('refuses with 409 LAST_ACTIVE_ADMIN and changes nothing', async () => {
      const { service, mocks } = createService();
      await expect(disableAdmin(mocks, service, 0)).rejects.toMatchObject({
        status: 409,
        response: { code: 'LAST_ACTIVE_ADMIN' },
      });
      expect(mocks.lockAdminAvailability).toHaveBeenCalledWith(
        mocks.transaction,
      );
      expect(mocks.updateUserStatus).not.toHaveBeenCalled();
      expect(mocks.revokeActiveUserSessions).not.toHaveBeenCalled();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    });

    it('allows disabling an admin while another admin stays active', async () => {
      const { service, mocks } = createService();
      await expect(disableAdmin(mocks, service, 1)).resolves.toMatchObject({
        status: 'DISABLED',
      });
      expect(mocks.countActiveAdminsExcluding).toHaveBeenCalledWith(
        USER_INTERNAL_ID,
        mocks.transaction,
      );
    });

    it('does not count admins when disabling a non-admin', async () => {
      const { service, mocks } = createService();
      mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
      mocks.findUserOperationalById.mockResolvedValue({
        id: USER_INTERNAL_ID,
        publicId: 'user-1',
        email: 'user@example.com',
        status: 'ACTIVE',
        emailVerifiedAt: NOW,
        userRoles: [{ role: { code: 'RECRUITER' } }],
      });
      mocks.updateUserStatus.mockResolvedValue({} as never);
      mocks.revokeActiveUserSessions.mockResolvedValue(0);
      mocks.recordAuditEvent.mockResolvedValue({} as never);
      await service.changeUserStatus(ADMIN_INTERNAL_ID, 'admin-1', 'user-1', {
        status: 'DISABLED',
        confirmation: 'DISABLE',
        reason: 'offboarding',
      });
      expect(mocks.countActiveAdminsExcluding).not.toHaveBeenCalled();
    });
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
    expect(mocks.realtime.companyAccessChanged).toHaveBeenCalledWith(
      'company-1',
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

function ownerMembership(id: bigint, userId: bigint, publicUserId: string) {
  return {
    id,
    publicId: `Member${id.toString().padStart(6, '0')}`,
    userId,
    companyId: COMPANY_INTERNAL_ID,
    role: 'OWNER',
    status: 'ACTIVE',
    joinedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    user: { publicId: publicUserId, email: `${publicUserId}@example.com` },
  };
}

function ownershipService(owners: ActiveCompanyOwner[] = []) {
  const fixture = createService();
  const { mocks } = fixture;
  mocks.lockCompanyByPublicId.mockResolvedValue(COMPANY_INTERNAL_ID);
  mocks.findCompanyOperationalById.mockResolvedValue({
    id: COMPANY_INTERNAL_ID,
    publicId: 'Company00001',
    name: 'QA company',
    slug: 'qa-company',
    status: 'ACTIVE',
    deletedAt: null,
  });
  mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
  mocks.findEligibleRecruiterById.mockResolvedValue({
    id: USER_INTERNAL_ID,
    publicId: 'TargetUser01',
    email: 'target@example.com',
  });
  mocks.findActiveOwners.mockResolvedValue(owners);
  mocks.findByCompanyAndUser.mockResolvedValue(null);
  mocks.upsertActiveOwner.mockResolvedValue(
    ownerMembership(31n, USER_INTERNAL_ID, 'TargetUser01'),
  );
  return fixture;
}

const assignment: AdminCompanyOwnerDto = {
  newOwnerUserId: 'TargetUser01',
  expectedOwnerUserIds: [],
  confirmation: 'ASSIGN_OWNER',
  reason: 'Assign QA owner',
};

describe('Admin company ownership', () => {
  const outgoing = ownerMembership(20n, 21n, 'OwnerUser001');
  const transfer: AdminCompanyOwnerDto = {
    ...assignment,
    expectedOwnerUserIds: [outgoing.user.publicId],
    confirmation: 'TRANSFER_OWNER',
    previousOwnerAction: 'KEEP_AS_RECRUITER',
  };

  it('assigns ownerless companies without synthesizing a profile or role', async () => {
    const { service, mocks } = ownershipService();
    expect(
      await service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        assignment,
      ),
    ).toEqual({
      id: 'Company00001',
      ownerUserId: 'TargetUser01',
      previousOwnerUserIds: [],
      previousOwnerAction: null,
    });
    expect(mocks.updateOutgoingOwners).not.toHaveBeenCalled();
    expect(mocks.upsertUserRole).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: ADMIN_INTERNAL_ID,
        action: 'ADMIN_COMPANY_OWNER_ASSIGNED',
        entityType: 'COMPANY',
        entityId: 'Company00001',
        metadata: expect.objectContaining({
          outgoingOwners: [],
          target: {
            userId: 'TargetUser01',
            membershipId: 'Member000031',
            previousMembership: null,
          },
          reason: assignment.reason,
        }),
      }),
      mocks.transaction,
    );
  });

  it('hints incoming and outgoing owners plus the company after the transfer commits', async () => {
    const { service, mocks } = ownershipService([outgoing]);
    mocks.recordAuditEvent.mockResolvedValue({ id: 1n } as never);
    await service.assignCompanyOwner(
      ADMIN_INTERNAL_ID,
      'Company00001',
      transfer,
    );
    expect(mocks.realtime.userChanged.mock.calls).toEqual([
      ['TargetUser01', 'access'],
      [outgoing.user.publicId, 'access'],
    ]);
    expect(mocks.realtime.companyAccessChanged).toHaveBeenCalledWith(
      'Company00001',
    );
  });

  it('does not hint when the ownership transaction fails', async () => {
    const { service, mocks } = ownershipService([outgoing]);
    mocks.recordAuditEvent.mockRejectedValueOnce(new Error('audit failed'));
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', transfer),
    ).rejects.toThrow('audit failed');
    expect(mocks.realtime.userChanged).not.toHaveBeenCalled();
    expect(mocks.realtime.companyAccessChanged).not.toHaveBeenCalled();
  });

  it.each([
    ['KEEP_AS_RECRUITER', 'ACTIVE'],
    ['REMOVE_COMPANY_ACCESS', 'LEFT'],
  ] as const)(
    'applies explicit %s to all outgoing owners',
    async (previousOwnerAction, status) => {
      const second = ownerMembership(22n, 23n, 'OwnerUser002');
      const { service, mocks } = ownershipService([outgoing, second]);
      const result = await service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        {
          ...transfer,
          previousOwnerAction,
          expectedOwnerUserIds: [second.user.publicId, outgoing.user.publicId],
        },
      );
      expect(result.previousOwnerUserIds).toEqual([
        outgoing.user.publicId,
        second.user.publicId,
      ]);
      expect(mocks.updateOutgoingOwners).toHaveBeenCalledWith(
        [outgoing.id, second.id],
        status,
        mocks.transaction,
      );
      expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ADMIN_COMPANY_OWNER_TRANSFERRED',
          metadata: expect.objectContaining({
            outgoingOwners: [outgoing, second].map((owner) => ({
              userId: owner.user.publicId,
              membershipId: owner.publicId,
              role: 'OWNER',
              status: 'ACTIVE',
            })),
            previousOwnerAction,
          }),
        }),
        mocks.transaction,
      );
    },
  );

  it('consolidates multiple active owners when the target already owns the company', async () => {
    const target = ownerMembership(31n, USER_INTERNAL_ID, 'TargetUser01');
    const { service, mocks } = ownershipService([outgoing, target]);
    mocks.findByCompanyAndUser.mockResolvedValue(target);
    expect(
      await service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', {
        ...transfer,
        expectedOwnerUserIds: ['TargetUser01', outgoing.user.publicId],
      }),
    ).toEqual(
      expect.objectContaining({
        previousOwnerUserIds: [outgoing.user.publicId],
      }),
    );
    expect(mocks.updateOutgoingOwners).toHaveBeenCalledWith(
      [outgoing.id],
      'ACTIVE',
      mocks.transaction,
    );
  });

  it.each(['ACTIVE', 'INVITED', 'SUSPENDED', 'LEFT'])(
    'reactivates target membership in %s without replacing joinedAt',
    async (status) => {
      const { service, mocks } = ownershipService();
      const previous = {
        ...ownerMembership(30n, USER_INTERNAL_ID, 'TargetUser01'),
        role: 'REVIEWER',
        status,
      };
      mocks.findByCompanyAndUser.mockResolvedValue(previous);
      await service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        assignment,
      );
      expect(mocks.upsertActiveOwner).toHaveBeenCalledWith(
        {
          companyId: COMPANY_INTERNAL_ID,
          userId: USER_INTERNAL_ID,
          joinedAt: NOW,
        },
        mocks.transaction,
      );
      expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            target: expect.objectContaining({
              previousMembership: {
                id: previous.publicId,
                role: 'REVIEWER',
                status,
                joinedAt: NOW.toISOString(),
              },
            }),
          }),
        }),
        mocks.transaction,
      );
    },
  );

  it('fills missing joinedAt on an existing target row', async () => {
    const { service, mocks } = ownershipService();
    mocks.findByCompanyAndUser.mockResolvedValue({
      ...ownerMembership(30n, USER_INTERNAL_ID, 'TargetUser01'),
      joinedAt: null,
    });
    await service.assignCompanyOwner(
      ADMIN_INTERNAL_ID,
      'Company00001',
      assignment,
    );
    expect(mocks.upsertActiveOwner).toHaveBeenCalledWith(
      expect.objectContaining({ joinedAt: expect.any(Date) }),
      mocks.transaction,
    );
  });

  it.each(['ACTIVE', 'SUSPENDED', 'ARCHIVED'])(
    'manages ownership without changing %s company lifecycle',
    async (status) => {
      const { service, mocks } = ownershipService();
      mocks.findCompanyOperationalById.mockResolvedValue({
        id: COMPANY_INTERNAL_ID,
        publicId: 'Company00001',
        name: 'QA',
        slug: 'qa',
        status,
        deletedAt: null,
      });
      await service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        assignment,
      );
      expect(mocks.updateCompanyStatus).not.toHaveBeenCalled();
    },
  );

  it('rejects a sole current owner without audit or mutations', async () => {
    const { service, mocks } = ownershipService([
      ownerMembership(31n, USER_INTERNAL_ID, 'TargetUser01'),
    ]);
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', {
        ...transfer,
        expectedOwnerUserIds: ['TargetUser01'],
      }),
    ).rejects.toThrow('User is already the company owner');
    expect(mocks.upsertActiveOwner).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('rejects a stale owner set before any membership mutation', async () => {
    const { service, mocks } = ownershipService([outgoing]);
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', assignment),
    ).rejects.toThrow('Company ownership changed. Reload and try again.');
    expect(mocks.updateOutgoingOwners).not.toHaveBeenCalled();
    expect(mocks.upsertActiveOwner).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 'UNKNOWN'])(
    'rejects transfer with missing or invalid action %s',
    async (action) => {
      const { service, mocks } = ownershipService([outgoing]);
      await expect(
        service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', {
          ...transfer,
          previousOwnerAction: action,
        } as AdminCompanyOwnerDto),
      ).rejects.toThrow('Previous owner action is required for transfer');
      expect(mocks.upsertActiveOwner).not.toHaveBeenCalled();
    },
  );

  it.each(['KEEP_AS_RECRUITER', null])(
    'rejects irrelevant action for ownerless assignment %s',
    async (action) => {
      const { service } = ownershipService();
      await expect(
        service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', {
          ...assignment,
          previousOwnerAction: action,
        } as AdminCompanyOwnerDto),
      ).rejects.toThrow(
        'Previous owner action is not allowed for initial assignment',
      );
    },
  );

  it('requires confirmation matching assignment versus transfer', async () => {
    await expect(
      ownershipService().service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        { ...assignment, confirmation: 'TRANSFER_OWNER' },
      ),
    ).rejects.toThrow('Confirmation must be ASSIGN_OWNER');
    await expect(
      ownershipService([outgoing]).service.assignCompanyOwner(
        ADMIN_INTERNAL_ID,
        'Company00001',
        { ...transfer, confirmation: 'ASSIGN_OWNER' },
      ),
    ).rejects.toThrow('Confirmation must be TRANSFER_OWNER');
  });

  it('distinguishes missing users from ineligible users', async () => {
    const { service, mocks } = ownershipService();
    mocks.lockUserByPublicId.mockResolvedValue(null);
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', assignment),
    ).rejects.toThrow('User not found');
    mocks.lockUserByPublicId.mockResolvedValue(USER_INTERNAL_ID);
    mocks.findEligibleRecruiterById.mockResolvedValue(null);
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', assignment),
    ).rejects.toThrow('New owner must be an active recruiter');
    expect(mocks.findActiveOwners).not.toHaveBeenCalled();
  });

  it('rejects missing and soft-deleted companies before locking a user', async () => {
    const { service, mocks } = ownershipService();
    mocks.lockCompanyByPublicId.mockResolvedValue(null);
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', assignment),
    ).rejects.toThrow('Company not found');
    mocks.lockCompanyByPublicId.mockResolvedValue(COMPANY_INTERNAL_ID);
    mocks.findCompanyOperationalById.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      publicId: 'Company00001',
      name: 'QA',
      slug: 'qa',
      status: 'ACTIVE',
      deletedAt: NOW,
    });
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', assignment),
    ).rejects.toThrow('Company not found');
    expect(mocks.lockUserByPublicId).not.toHaveBeenCalled();
  });

  it('does not swallow audit transaction failure', async () => {
    const { service, mocks } = ownershipService([outgoing]);
    mocks.recordAuditEvent.mockRejectedValue(
      new Error('audit foreign key failed'),
    );
    await expect(
      service.assignCompanyOwner(ADMIN_INTERNAL_ID, 'Company00001', transfer),
    ).rejects.toThrow('audit foreign key failed');
    expect(mocks.upsertActiveOwner).toHaveBeenCalledWith(
      expect.anything(),
      mocks.transaction,
    );
  });

  it('projects picker users without password, sessions or internal IDs', async () => {
    const { service, mocks } = ownershipService();
    mocks.listEligibleRecruiters.mockResolvedValue({
      items: [
        {
          publicId: 'TargetUser01',
          email: 'target@example.com',
          recruiterProfile: null,
        },
        {
          publicId: 'TargetUser02',
          email: 'other@example.com',
          recruiterProfile: { fullName: 'QA Recruiter' },
        },
      ],
      total: 21,
    });
    expect(
      await service.listEligibleRecruiters({ page: 2, limit: 20 }),
    ).toEqual({
      items: [
        { id: 'TargetUser01', email: 'target@example.com', fullName: null },
        {
          id: 'TargetUser02',
          email: 'other@example.com',
          fullName: 'QA Recruiter',
        },
      ],
      pagination: { page: 2, limit: 20, total: 21, totalPages: 2 },
    });
  });
});

describe('Admin company history visibility', () => {
  it('returns deleted company state in catalogue and detail without hiding historical rows', async () => {
    const { service, mocks } = createService();
    const company = {
      id: COMPANY_INTERNAL_ID,
      publicId: 'Company00001',
      name: 'Deleted QA',
      slug: 'deleted-qa',
      status: 'ARCHIVED',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: NOW,
    };
    mocks.listCompanies.mockResolvedValue({
      items: [
        { ...company, _count: { memberships: 0, jobs: 0 }, memberships: [] },
      ],
      total: 1,
    });
    mocks.findCompanyWithMembers.mockResolvedValue({
      ...company,
      memberships: [],
    });
    expect(await service.listCompanies({ page: 1, limit: 20 })).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({ id: company.publicId, deletedAt: NOW }),
        ],
        pagination: expect.objectContaining({ total: 1 }),
      }),
    );
    expect(await service.getCompany(company.publicId)).toEqual(
      expect.objectContaining({ deletedAt: NOW, memberships: [] }),
    );
  });
});

describe('AdminService.changeJobStatus reinstate', () => {
  function build(deadline: Date | null) {
    const updateJobStatus = jest.fn(async () => undefined);
    const record = jest.fn(async () => undefined);
    const repository = {
      lockJobByPublicId: jest.fn(async () => 7n),
      findJobOperationalById: jest.fn(async () => ({
        id: 7n,
        publicId: 'job',
        status: 'CLOSED',
        closedAt: new Date(),
        deletedAt: null,
        currentPublishedVersionId: 70n,
        company: { id: 1n, publicId: 'co', name: 'Co', status: 'ACTIVE' },
      })),
      findJobVersionDeadline: jest.fn(async () => ({
        applicationDeadline: deadline,
      })),
      updateJobStatus,
    } as unknown as AdminRepository;
    const prisma = {
      $transaction: async (cb: (tx: unknown) => unknown) => cb({}),
    } as unknown as PrismaService;
    const service = new AdminService(
      repository,
      { record } as unknown as AuditService,
      prisma,
      {} as CompaniesRepository,
      {} as CompanyMembershipsRepository,
      {} as CompanyIndustriesRepository,
      {} as IndustriesRepository,
      {} as AiRunRecoveryRepository,
      {} as AiRunRealtimeNotifier,
      {} as DomainRealtimePublisher,
    );
    return { service, updateJobStatus, record };
  }
  const dto = { action: 'REINSTATE', reason: 'Reviewed after appeal' } as never;

  it('rejects an expired pinned version before mutating or auditing', async () => {
    const { service, updateJobStatus, record } = build(
      new Date(Date.now() - 1000),
    );
    await expect(service.changeJobStatus(1n, 'job', dto)).rejects.toMatchObject(
      { response: { code: 'JOB_APPLICATION_DEADLINE_EXPIRED' } },
    );
    expect(updateJobStatus).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('reinstates when the deadline is open', async () => {
    const { service, updateJobStatus } = build(null);
    await service.changeJobStatus(1n, 'job', dto);
    expect(updateJobStatus).toHaveBeenCalledWith(7n, 'PUBLISHED', null, {});
  });
});
