import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { CompaniesRepository } from './repositories/companies.repository';
import { FileStorageService } from '../files/file-storage.service';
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
  logoFileObjectId: null,
  logoFile: null,
  logoSourceUrl: null,
  _count: { jobs: 12 },
};

function createMocks() {
  const findPublicPage = jest.fn<CompaniesRepository['findPublicPage']>();
  const countPublic = jest.fn<CompaniesRepository['countPublic']>();
  const findPublicByPublicId =
    jest.fn<CompaniesRepository['findPublicByPublicId']>();
  const findPublicLogo = jest.fn<CompaniesRepository['findPublicLogo']>();
  const open = jest.fn<FileStorageService['open']>();
  findPublicPage.mockResolvedValue([publicCompany] as never);
  countPublic.mockResolvedValue(1);
  findPublicByPublicId.mockResolvedValue(publicCompany as never);
  const repository = {
    findPublicPage,
    countPublic,
    findPublicByPublicId,
    findPublicLogo,
  } as unknown as CompaniesRepository;
  return {
    service: new PublicCompaniesService(repository, {
      open,
    } as unknown as FileStorageService),
    mocks: {
      findPublicPage,
      countPublic,
      findPublicByPublicId,
      findPublicLogo,
      open,
    },
  };
}

describe('PublicCompaniesService', () => {
  it('lists public companies with safe fields and pagination', async () => {
    const { service, mocks } = createMocks();
    const result = await service.list({
      q: 'acme',
      industryId: ['01K50M2IND12'],
      locationId: 'AbCdEfGhIjKl',
      page: 2,
      limit: 10,
    });
    expect(mocks.findPublicPage).toHaveBeenCalledWith(
      expect.objectContaining({
        q: 'acme',
        industryId: ['01K50M2IND12'],
        locationId: 'AbCdEfGhIjKl',
        skip: 10,
        take: 10,
        now: expect.any(Date),
      }),
    );
    expect(mocks.countPublic).toHaveBeenCalledWith(
      expect.objectContaining({
        q: 'acme',
        industryId: ['01K50M2IND12'],
        locationId: 'AbCdEfGhIjKl',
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
          logoUrl: null,
        },
      ],
      pagination: { page: 2, limit: 10, total: 1, totalPages: 1 },
    });
    expect(result.items[0]).not.toHaveProperty('createdByUserId');
    expect(result.items[0]).not.toHaveProperty('memberships');
  });

  it('forwards size and min-active-jobs filters to the repository', async () => {
    const { service, mocks } = createMocks();
    await service.list({
      sizeMin: 50,
      sizeMax: 500,
      minActiveJobs: 5,
      page: 1,
      limit: 20,
    });
    expect(mocks.findPublicPage).toHaveBeenCalledWith(
      expect.objectContaining({ sizeMin: 50, sizeMax: 500, minActiveJobs: 5 }),
    );
    expect(mocks.countPublic).toHaveBeenCalledWith(
      expect.objectContaining({ sizeMin: 50, sizeMax: 500, minActiveJobs: 5 }),
    );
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

  it('includes a versioned logoUrl only when the company has a logo', async () => {
    const { service, mocks } = createMocks();
    mocks.findPublicByPublicId.mockResolvedValue({
      ...publicCompany,
      logoFileObjectId: 7n,
      logoFile: { sha256: 'abcdef0123456789' },
    } as never);
    await expect(service.detail('01K50M2ABC12')).resolves.toMatchObject({
      logoUrl: '/api/public/companies/01K50M2ABC12/logo?v=abcdef01',
    });
    mocks.findPublicByPublicId.mockResolvedValue(publicCompany as never);
    await expect(service.detail('01K50M2ABC12')).resolves.toMatchObject({
      logoUrl: null,
    });
  });

  it('opens the logo stream together with its hash', async () => {
    const { service, mocks } = createMocks();
    const opened = { stream: {}, contentType: 'image/png', sizeBytes: 4n };
    mocks.findPublicLogo.mockResolvedValue({
      logoFileObjectId: 7n,
      logoFile: { sha256: 'abcdef0123456789' },
    });
    mocks.open.mockResolvedValue(opened as never);
    await expect(service.openLogo('01K50M2ABC12')).resolves.toEqual({
      ...opened,
      sha256: 'abcdef0123456789',
    });
    expect(mocks.open).toHaveBeenCalledWith(7n);
  });

  it('returns NotFound when the company has no logo', async () => {
    const { service, mocks } = createMocks();
    mocks.findPublicLogo.mockResolvedValue({
      logoFileObjectId: null,
      logoFile: null,
    });
    await expect(service.openLogo('01K50M2ABC12')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    mocks.findPublicLogo.mockResolvedValue(null);
    await expect(service.openLogo('01K50M2ABC12')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mocks.open).not.toHaveBeenCalled();
  });
});
