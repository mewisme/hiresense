import { describe, expect, it, jest } from '@jest/globals';
import { AuditService } from '../audit/audit.service';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

const NOW = new Date('2026-09-12T00:00:00.000Z');

function createService() {
  const getOverview = jest.fn<AdminRepository['getOverview']>();
  const listUsers = jest.fn<AdminRepository['listUsers']>();
  const listCompanies = jest.fn<AdminRepository['listCompanies']>();
  const findCompanyWithMembers =
    jest.fn<AdminRepository['findCompanyWithMembers']>();
  const listJobs = jest.fn<AdminRepository['listJobs']>();
  const listApplications = jest.fn<AdminRepository['listApplications']>();
  const listAiRuns = jest.fn<AdminRepository['listAiRuns']>();
  const listAuditEvents = jest.fn<AuditService['list']>();
  const repository = {
    getOverview,
    listUsers,
    listCompanies,
    findCompanyWithMembers,
    listJobs,
    listApplications,
    listAiRuns,
  } as unknown as AdminRepository;
  return {
    service: new AdminService(repository, {
      list: listAuditEvents,
    } as unknown as AuditService),
    mocks: {
      getOverview,
      listUsers,
      listCompanies,
      findCompanyWithMembers,
      listJobs,
      listApplications,
      listAiRuns,
      listAuditEvents,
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
          id: 'user-1',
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

  it('maps jobs without job description payloads', async () => {
    const { service, mocks } = createService();
    mocks.listJobs.mockResolvedValue({
      items: [
        {
          id: 'job-1',
          slug: 'backend-engineer',
          status: 'PUBLISHED',
          firstPublishedAt: NOW,
          closedAt: null,
          createdAt: NOW,
          company: { id: 'company-1', name: 'Acme', slug: 'acme' },
          job_versions_jobs_current_published_version_id_idTojob_versions: {
            id: 'version-1',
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
      id: 'company-1',
      name: 'Acme',
      slug: 'acme',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
      memberships: [
        {
          id: 'membership-1',
          role: 'OWNER',
          status: 'ACTIVE',
          joinedAt: NOW,
          createdAt: NOW,
          user: {
            id: 'user-1',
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
          id: 'audit-1',
          action: 'ADMIN_USER_DISABLED',
          entityType: 'USER',
          entityId: 'user-1',
          requestId: 'req-1',
          metadata: { reason: 'support-request' },
          createdAt: NOW,
          actor: { id: 'admin-1', email: 'admin@example.com' },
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
});
