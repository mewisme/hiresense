import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { CompaniesRepository } from './repositories/companies.repository';
import { PublicCompaniesService } from './public-companies.service';

const now = new Date('2026-09-13T08:00:00.000Z');
const publicCompany = {
  id: 10n,
  publicId: '01K50M2ABC12',
  name: 'Acme Vietnam',
  slug: 'mkt-100',
  description: 'Technology company',
  websiteUrl: 'https://example.com',
  headquartersAddress: 'Hanoi',
  companySizeMin: 100,
  companySizeMax: 500,
  status: 'ACTIVE',
  createdByUserId: 1n,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
  industries: [
    {
      companyId: 10n,
      industryId: 20n,
      ordinal: 0,
      createdAt: now,
      industry: {
        id: 20n,
        publicId: '01K50M2IND12',
        name: 'Software',
        normalizedName: 'software',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    },
  ],
  _count: { jobs: 12 },
};

function createMocks() {
  const findPublicPage = jest.fn<CompaniesRepository['findPublicPage']>();
  const countPublic = jest.fn<CompaniesRepository['countPublic']>();
  const findPublicByPublicId =
    jest.fn<CompaniesRepository['findPublicByPublicId']>();
  findPublicPage.mockResolvedValue([publicCompany]);
  countPublic.mockResolvedValue(1);
  findPublicByPublicId.mockResolvedValue(publicCompany);
  const repository = {
    findPublicPage,
    countPublic,
    findPublicByPublicId,
  } as unknown as CompaniesRepository;
  return {
    service: new PublicCompaniesService(repository),
    mocks: { findPublicPage, countPublic, findPublicByPublicId },
  };
}

describe('PublicCompaniesService', () => {
  it('lists public companies with safe fields and pagination', async () => {
    const { service, mocks } = createMocks();
    const result = await service.list({
      q: 'acme',
      industryId: '01K50M2IND12',
      location: 'Hanoi',
      page: 2,
      limit: 10,
    });
    expect(mocks.findPublicPage).toHaveBeenCalledWith(
      expect.objectContaining({
        q: 'acme',
        industryId: '01K50M2IND12',
        location: 'Hanoi',
        skip: 10,
        take: 10,
        now: expect.any(Date),
      }),
    );
    expect(mocks.countPublic).toHaveBeenCalledWith(
      expect.objectContaining({
        q: 'acme',
        industryId: '01K50M2IND12',
        location: 'Hanoi',
        now: expect.any(Date),
      }),
    );
    expect(result).toEqual({
      items: [
        {
          id: '01K50M2ABC12',
          name: 'Acme Vietnam',
          slug: 'mkt-100',
          description: 'Technology company',
          websiteUrl: 'https://example.com',
          headquartersAddress: 'Hanoi',
          companySizeMin: 100,
          companySizeMax: 500,
          industries: [{ id: '01K50M2IND12', name: 'Software' }],
          activeJobCount: 12,
        },
      ],
      pagination: { page: 2, limit: 10, total: 1, totalPages: 1 },
    });
    expect(result.items[0]).not.toHaveProperty('createdByUserId');
    expect(result.items[0]).not.toHaveProperty('memberships');
  });

  it('returns a public company detail without ownership data', async () => {
    const { service } = createMocks();
    const result = await service.detail('01K50M2ABC12');
    expect(result.id).toBe('01K50M2ABC12');
    expect(result.activeJobCount).toBe(12);
    expect(result).not.toHaveProperty('createdByUserId');
  });

  it('returns NotFound when the company is not publicly available', async () => {
    const { service, mocks } = createMocks();
    mocks.findPublicByPublicId.mockResolvedValue(null);
    await expect(service.detail('01K50M2ABC12')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
