import { describe, expect, it, jest } from '@jest/globals';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

const NOW = new Date('2026-09-12T00:00:00.000Z');

function createService() {
  const getOverview = jest.fn<AdminRepository['getOverview']>();
  const listUsers = jest.fn<AdminRepository['listUsers']>();
  const listCompanies = jest.fn<AdminRepository['listCompanies']>();
  const listAiRuns = jest.fn<AdminRepository['listAiRuns']>();
  const repository = {
    getOverview,
    listUsers,
    listCompanies,
    listAiRuns,
  } as unknown as AdminRepository;
  return {
    service: new AdminService(repository),
    mocks: { getOverview, listUsers, listCompanies, listAiRuns },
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
});
