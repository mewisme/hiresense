import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { CompanyAccessService } from './company-access.service';
import { CompaniesService } from './companies.service';
import type { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import type { CompanyMembershipsRepository } from './repositories/company-memberships.repository';
import type { CompaniesRepository } from './repositories/companies.repository';
import type { IndustriesRepository } from './repositories/industries.repository';

function company(overrides: Record<string, unknown> = {}) {
  return {
    id: 'company-id',
    name: 'HireSense Labs',
    slug: 'hiresense-labs',
    description: null,
    websiteUrl: null,
    headquartersAddress: null,
    companySizeMin: null,
    companySizeMax: null,
    status: 'ACTIVE',
    createdAt: new Date('2026-09-12T00:00:00.000Z'),
    updatedAt: new Date('2026-09-12T00:00:00.000Z'),
    industries: [],
    ...overrides,
  };
}

describe('CompaniesService', () => {
  function createService(options: { role?: string } = {}) {
    const tx = {};
    const prisma = {
      $transaction: jest.fn(
        async (callback: (transaction: object) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    const create = jest.fn(async () => company());
    const update = jest.fn(async () => company());
    const findByIdWithIndustries = jest.fn(async () => company());
    const companiesRepository = {
      create,
      update,
      findByIdWithIndustries,
    } as unknown as CompaniesRepository;
    const membershipCreate = jest.fn(async () => ({ id: 'membership-id' }));
    const membershipsRepository = {
      create: membershipCreate,
      findActiveByUserId: jest.fn(async () => []),
    } as unknown as CompanyMembershipsRepository;
    const replace = jest.fn(async () => ({ count: 0 }));
    const companyIndustriesRepository = {
      replace,
    } as unknown as CompanyIndustriesRepository;
    const upsertByNames = jest.fn(async (names: string[]) =>
      names.map((name, index) => ({ id: `industry-${index}`, name })),
    );
    const industriesRepository = {
      upsertByNames,
    } as unknown as IndustriesRepository;
    const requireActiveMembership = jest.fn(async () => ({
      role: options.role ?? 'RECRUITER',
      company: company({ companySizeMin: 10, companySizeMax: 100 }),
    }));
    const companyAccessService = {
      requireActiveMembership,
    } as unknown as CompanyAccessService;

    return {
      service: new CompaniesService(
        prisma,
        companiesRepository,
        membershipsRepository,
        companyIndustriesRepository,
        industriesRepository,
        companyAccessService,
      ),
      mocks: {
        create,
        update,
        findByIdWithIndustries,
        membershipCreate,
        replace,
        upsertByNames,
        requireActiveMembership,
      },
      tx,
    };
  }

  it('creates company, OWNER membership and ordered industries in one transaction', async () => {
    const { service, mocks, tx } = createService();
    mocks.findByIdWithIndustries.mockResolvedValue(
      company({
        headquartersAddress: 'Ho Chi Minh City, Vietnam',
        industries: [
          {
            industry: {
              id: 'industry-0',
              name: 'Financial Services',
              normalizedName: 'financial services',
            },
          },
          {
            industry: {
              id: 'industry-1',
              name: 'Technology',
              normalizedName: 'technology',
            },
          },
        ],
      }) as never,
    );

    const result = await service.createCompany('user-id', {
      name: 'HireSense Labs',
      headquartersAddress: 'Ho Chi Minh City, Vietnam',
      industries: ['Financial Services', 'Technology'],
    });

    expect(result).toMatchObject({
      name: 'HireSense Labs',
      headquartersAddress: 'Ho Chi Minh City, Vietnam',
      industries: [{ name: 'Financial Services' }, { name: 'Technology' }],
    });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'HireSense Labs',
        slug: 'hiresense-labs',
        headquartersAddress: 'Ho Chi Minh City, Vietnam',
        createdByUserId: 'user-id',
      }),
      tx,
    );
    expect(mocks.membershipCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-id',
        userId: 'user-id',
        role: 'OWNER',
        status: 'ACTIVE',
      }),
      tx,
    );
    expect(mocks.upsertByNames).toHaveBeenCalledWith(
      ['Financial Services', 'Technology'],
      tx,
    );
    expect(mocks.replace).toHaveBeenCalledWith(
      'company-id',
      ['industry-0', 'industry-1'],
      tx,
    );
  });

  it('uses an explicitly supplied slug', async () => {
    const { service, mocks } = createService();
    await service.createCompany('user-id', {
      name: 'HireSense Vietnam',
      slug: 'hiresense-vn',
    });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'hiresense-vn' }),
      expect.anything(),
    );
  });

  it('updates profile and replaces industries atomically', async () => {
    const { service, mocks, tx } = createService();
    mocks.findByIdWithIndustries.mockResolvedValue(
      company({
        name: 'Updated Co',
        companySizeMin: 20,
        companySizeMax: 100,
        industries: [
          {
            industry: {
              id: 'industry-0',
              name: 'Healthcare',
              normalizedName: 'healthcare',
            },
          },
        ],
      }) as never,
    );

    const result = await service.updateCompany('user-id', 'company-id', {
      name: 'Updated Co',
      companySizeMin: 20,
      industries: ['Healthcare'],
    });

    expect(mocks.requireActiveMembership).toHaveBeenCalledWith(
      'user-id',
      'company-id',
      ['OWNER', 'ADMIN', 'RECRUITER'],
      tx,
    );
    expect(mocks.update).toHaveBeenCalledWith(
      'company-id',
      expect.objectContaining({ name: 'Updated Co', companySizeMin: 20 }),
      tx,
    );
    expect(mocks.replace).toHaveBeenCalledWith(
      'company-id',
      ['industry-0'],
      tx,
    );
    expect(result).toMatchObject({
      name: 'Updated Co',
      industries: [{ name: 'Healthcare' }],
    });
  });

  it('validates partial company size updates against the stored range', async () => {
    const { service, mocks } = createService();

    await expect(
      service.updateCompany('user-id', 'company-id', { companySizeMin: 120 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('rejects empty update payloads', async () => {
    const { service, mocks } = createService();
    await expect(
      service.updateCompany('user-id', 'company-id', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.requireActiveMembership).not.toHaveBeenCalled();
  });

  it('propagates membership denial and never mutates the company', async () => {
    const { service, mocks } = createService({ role: 'REVIEWER' });
    mocks.requireActiveMembership.mockRejectedValue(
      new ForbiddenException('Insufficient company permission'),
    );

    await expect(
      service.updateCompany('user-id', 'company-id', {
        name: 'Blocked update',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
