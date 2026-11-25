import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { CompanyAccessService } from './company-access.service';
import { CompaniesService } from './companies.service';
import type { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import type { CompanyMembershipsRepository } from './repositories/company-memberships.repository';
import type { CompaniesRepository } from './repositories/companies.repository';
import type { IndustriesRepository } from './repositories/industries.repository';

const actor = { id: 1n, roles: ['RECRUITER'] as const };
const admin = { id: 2n, roles: ['ADMIN'] as const };

function company(overrides: Record<string, unknown> = {}) {
  return {
    id: 'company-id',
    publicId: 'Company00001',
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
  function createService(
    options: { role?: string; scope?: 'SYSTEM_ADMIN' | 'COMPANY_MEMBER' } = {},
  ) {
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
    const findActiveByUserId = jest.fn<
      CompanyMembershipsRepository['findActiveByUserId']
    >(async () => []);
    const membershipsRepository = {
      create: membershipCreate,
      findActiveByUserId,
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
    const requireCompanyAccess = jest.fn(async () => ({
      scope: options.scope ?? 'COMPANY_MEMBER',
      membership:
        options.scope === 'SYSTEM_ADMIN'
          ? null
          : {
              publicId: 'Membership01',
              role: options.role ?? 'RECRUITER',
              status: 'ACTIVE',
              joinedAt: null,
            },
      company: company({ companySizeMin: 10, companySizeMax: 100 }),
    }));
    const companyAccessService = {
      requireCompanyAccess,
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
        findActiveByUserId,
        membershipCreate,
        replace,
        upsertByNames,
        requireCompanyAccess,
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

    const result = await service.createCompany(actor, {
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
        createdByUserId: actor.id,
      }),
      tx,
    );
    expect(mocks.membershipCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-id',
        userId: actor.id,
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
    await service.createCompany(actor, {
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

    const result = await service.updateCompany(actor, 'company-id', {
      name: 'Updated Co',
      companySizeMin: 20,
      industries: ['Healthcare'],
    });

    expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
      actor,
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
      service.updateCompany(actor, 'company-id', { companySizeMin: 120 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('rejects empty update payloads', async () => {
    const { service, mocks } = createService();
    await expect(
      service.updateCompany(actor, 'company-id', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.requireCompanyAccess).not.toHaveBeenCalled();
  });

  it('propagates membership denial and never mutates the company', async () => {
    const { service, mocks } = createService({ role: 'REVIEWER' });
    mocks.requireCompanyAccess.mockRejectedValue(
      new ForbiddenException('Insufficient company permission'),
    );

    await expect(
      service.updateCompany(actor, 'company-id', {
        name: 'Blocked update',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('creates an ownerless company for system Admin and retains actor attribution', async () => {
    const { service, mocks, tx } = createService();
    await service.createCompany(admin, { name: 'Admin Created' });
    expect(mocks.membershipCreate).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ createdByUserId: admin.id }),
      tx,
    );
  });

  it('exposes global permissions without fabricating a membership', async () => {
    const { service } = createService({ scope: 'SYSTEM_ADMIN' });
    expect(await service.getCompanyForActor(admin, 'company-id')).toEqual(
      expect.objectContaining({
        membership: null,
        accessScope: 'SYSTEM_ADMIN',
        permissions: { canManageCompany: true, canManageJobs: true },
      }),
    );
  });

  it('exposes only the public membership id and keeps Reviewer read-only', async () => {
    const { service } = createService({ role: 'REVIEWER' });
    const result = await service.getCompanyForActor(actor, 'company-id');
    expect(result.membership).toEqual({
      id: 'Membership01',
      role: 'REVIEWER',
      status: 'ACTIVE',
      joinedAt: null,
    });
    expect(result.permissions).toEqual({
      canManageCompany: false,
      canManageJobs: false,
    });
  });

  it('keeps membership listings real and uses a single public id field', async () => {
    const { service, mocks } = createService();
    mocks.findActiveByUserId.mockResolvedValue([
      {
        publicId: 'Membership01',
        role: 'RECRUITER',
        status: 'ACTIVE',
        joinedAt: null,
        company: company(),
      },
    ] as never);
    const result = await service.getMyCompanies(admin.id);
    expect(result).toEqual([
      expect.objectContaining({
        id: 'Membership01',
        role: 'RECRUITER',
        status: 'ACTIVE',
      }),
    ]);
    expect(result[0]).not.toHaveProperty('publicId');
  });
});
