import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../../generated/prisma/client';
import { toPublicJobResponse } from './public-job-response.mapper';

const now = new Date('2026-08-16T00:00:00.000Z');
const companyId = 'Company00001';
const jobId = 'Job000000001';
const versionId = 'Version000001';
const skillId = 'Skill0000001';

function category(id: bigint, publicId: string, name: string, level: number) {
  return {
    id,
    publicId,
    source: 'topcv',
    externalId: Number(id),
    level,
    name,
    slug: publicId.toLowerCase(),
    createdAt: now,
    updatedAt: now,
  };
}

function publicJob() {
  return {
    id: 10n,
    publicId: jobId,
    companyId: 1n,
    createdByUserId: 2n,
    slug: 'backend-developer-12345678',
    status: 'PUBLISHED',
    currentPublishedVersionId: 20n,
    firstPublishedAt: now,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    company: {
      id: 1n,
      publicId: companyId,
      name: 'HireSense Company',
      slug: 'hiresense-company',
      description: 'Software company',
      websiteUrl: 'https://example.com',
      headquartersAddress: null,
      companySizeMin: 10,
      companySizeMax: 50,
      status: 'ACTIVE',
      createdByUserId: 2n,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      logoFileObjectId: null,
      logoFile: null,
      logoSourceUrl: null,
    },
  };
}

function publicVersion() {
  return {
    id: 20n,
    publicId: versionId,
    jobId: 10n,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    title: 'Backend Developer',
    summary: 'Backend position',
    description: 'Develop backend services.',
    responsibilities: 'Build APIs and write tests.',
    requirements: ['TypeScript is required.'],
    benefits: ['Flexible working.'],
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: 12,
    experienceMaxMonths: 36,
    educationMinDegree: null,
    salaryMin: new Prisma.Decimal('15000000.0000'),
    salaryMax: new Prisma.Decimal('30000000.0000'),
    salaryCurrency: 'VND',
    applicationDeadline: new Date('2026-09-16T00:00:00.000Z'),
    createdByUserId: 2n,
    publishedAt: now,
    createdAt: now,
    seniorityLevel: 'TEAM_LEAD',
    seniorityLabel: 'Trưởng nhóm',
    openings: 2,
    genderRequirement: 'MALE',
    ageMin: 18,
    ageMax: 35,
    requirementTags: ['Có xe máy'],
    salaryNegotiable: false,
    salaryPeriod: 'MONTH',
    salaryBasis: 'GROSS',
    workingTime: ['Thứ 2 - Thứ 6'],
    howToApply: ['Ứng tuyển trực tuyến'],
    managementExperienceMonths: 12,
    locations: [
      {
        id: 40n,
        jobVersionId: 20n,
        displayName: 'Ho Chi Minh City',
        city: 'Ho Chi Minh City',
        region: null,
        countryCode: 'VN',
        streetAddress: '205 Lê Văn Phẩm',
        ward: 'Thới Sơn',
        postalCode: '870000',
        addressText: '205 Lê Văn Phẩm, Thới Sơn',
        ordinal: 0,
        createdAt: now,
      },
    ],
    skills: [
      {
        id: 30n,
        jobVersionId: 20n,
        skillId: 31n,
        importance: 5,
        isRequired: true,
        weight: new Prisma.Decimal('1.000000'),
        minExperienceMonths: 12,
        createdAt: now,
        skill: {
          id: 31n,
          publicId: skillId,
          categoryId: null,
          name: 'NestJS',
          normalizedName: 'nestjs',
          description: null,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
    categories: [
      {
        jobVersionId: 20n,
        ordinal: 0,
        level1CategoryId: 1n,
        level2CategoryId: 2n,
        level3CategoryId: 3n,
        level1Category: category(1n, 'Category0001', 'Kinh doanh', 1),
        level2Category: category(2n, 'Category0002', 'Bán hàng', 2),
        level3Category: category(3n, 'Category0003', 'Bán hàng trực tiếp', 3),
      },
      {
        jobVersionId: 20n,
        ordinal: 1,
        level1CategoryId: 4n,
        level2CategoryId: null,
        level3CategoryId: null,
        level1Category: category(4n, 'Category0004', 'Marketing', 1),
        level2Category: null,
        level3Category: null,
      },
    ],
    industries: [
      {
        jobVersionId: 20n,
        industryId: 50n,
        ordinal: 0,
        industry: {
          id: 50n,
          publicId: 'Industry0001',
          name: 'FMCG',
          normalizedName: 'fmcg',
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
    benefitTags: [
      {
        jobVersionId: 20n,
        benefitTagId: 60n,
        kind: 'ALLOWANCE',
        ordinal: 0,
        benefitTag: {
          id: 60n,
          publicId: 'Benefit00001',
          name: 'Ăn trưa',
          normalizedName: 'ăn trưa',
          createdAt: now,
        },
      },
    ],
  };
}

describe('public-job-response.mapper', () => {
  describe('toPublicJobResponse', () => {
    it('maps public job identity and lifecycle fields', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.id).toBe(jobId);
      expect(result.slug).toBe('backend-developer-12345678');
      expect(result.status).toBe('PUBLISHED');
      expect(result.firstPublishedAt).toBe(now);
    });

    it('maps safe public company fields', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.company).toEqual({
        id: companyId,
        name: 'HireSense Company',
        slug: 'hiresense-company',
        description: 'Software company',
        websiteUrl: 'https://example.com',
        headquartersAddress: null,
        logoUrl: null,
      });
    });

    it('does not expose company internal fields', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.company).not.toHaveProperty('createdByUserId');
      expect(result.company).not.toHaveProperty('deletedAt');
      expect(result.company).not.toHaveProperty('status');
      expect(result.company).not.toHaveProperty('createdAt');
      expect(result.company).not.toHaveProperty('updatedAt');
    });

    it('maps the exact published version snapshot', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version).toEqual(
        expect.objectContaining({
          id: versionId,
          versionNo: 1,
          title: 'Backend Developer',
          summary: 'Backend position',
          description: 'Develop backend services.',
          responsibilities: 'Build APIs and write tests.',
          benefits: ['Flexible working.'],
          employmentType: 'FULL_TIME',
          workplaceType: 'HYBRID',
          experienceMinMonths: 12,
          experienceMaxMonths: 36,
          educationMinDegree: null,
          salaryCurrency: 'VND',
          publishedAt: now,
        }),
      );
    });

    it('converts salary Decimal values to strings', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version.salaryMin).toBe('15000000');
      expect(result.version.salaryMax).toBe('30000000');
      expect(typeof result.version.salaryMin).toBe('string');
      expect(typeof result.version.salaryMax).toBe('string');
    });

    it('keeps nullable salary values as null', () => {
      const result = toPublicJobResponse(publicJob(), {
        ...publicVersion(),
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
      });

      expect(result.version.salaryMin).toBeNull();
      expect(result.version.salaryMax).toBeNull();
      expect(result.version.salaryCurrency).toBeNull();
    });

    it('maps canonical job skills', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version.skills).toEqual([
        {
          skillId,
          name: 'NestJS',
          importance: 5,
          isRequired: true,
          weight: '1',
          minExperienceMonths: 12,
        },
      ]);
    });

    it('converts skill weight Decimal to string', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version.skills[0]?.weight).toBe('1');
      expect(typeof result.version.skills[0]?.weight).toBe('string');
    });

    it('supports a published job version without skills', () => {
      const result = toPublicJobResponse(publicJob(), {
        ...publicVersion(),
        skills: [],
      });

      expect(result.version.skills).toEqual([]);
    });

    it('maps structured source fields, categories, industries and benefits', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version).toEqual(
        expect.objectContaining({
          requirements: ['TypeScript is required.'],
          benefits: ['Flexible working.'],
          seniorityLevel: 'TEAM_LEAD',
          seniorityLabel: 'Trưởng nhóm',
          openings: 2,
          genderRequirement: 'MALE',
          ageMin: 18,
          ageMax: 35,
          requirementTags: ['Có xe máy'],
          salaryNegotiable: false,
          salaryPeriod: 'MONTH',
          salaryBasis: 'GROSS',
          workingTime: ['Thứ 2 - Thứ 6'],
          howToApply: ['Ứng tuyển trực tuyến'],
          managementExperienceMonths: 12,
        }),
      );
      expect(result.version.categories).toEqual([
        {
          id: 'Category0003',
          name: 'Bán hàng trực tiếp',
          path: ['Kinh doanh', 'Bán hàng', 'Bán hàng trực tiếp'],
        },
        { id: 'Category0004', name: 'Marketing', path: ['Marketing'] },
      ]);
      expect(result.version.industries).toEqual([
        { id: 'Industry0001', name: 'FMCG' },
      ]);
      expect(result.version.benefitTags).toEqual([
        { name: 'Ăn trưa', kind: 'ALLOWANCE' },
      ]);
      expect(result.version.locations[0]).toEqual(
        expect.objectContaining({
          streetAddress: '205 Lê Văn Phẩm',
          ward: 'Thới Sơn',
          postalCode: '870000',
          addressText: '205 Lê Văn Phẩm, Thới Sơn',
        }),
      );
    });

    it('exposes the versioned company logo url when a logo exists', () => {
      const job = publicJob();
      const result = toPublicJobResponse(
        {
          ...job,
          company: {
            ...job.company,
            logoFileObjectId: 9n,
            logoFile: { sha256: '0123456789abcdef' },
          },
        },
        publicVersion(),
      );

      expect(result.company.logoUrl).toBe(
        `/api/public/companies/${companyId}/logo?v=01234567`,
      );
    });

    it('does not expose Job internal ownership fields', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result).not.toHaveProperty('companyId');
      expect(result).not.toHaveProperty('createdByUserId');
      expect(result).not.toHaveProperty('currentPublishedVersionId');
      expect(result).not.toHaveProperty('closedAt');
      expect(result).not.toHaveProperty('deletedAt');
      expect(result).not.toHaveProperty('updatedAt');
    });

    it('does not expose JobVersion internal fields', () => {
      const result = toPublicJobResponse(publicJob(), publicVersion());

      expect(result.version).not.toHaveProperty('jobId');
      expect(result.version).not.toHaveProperty('createdByUserId');
      expect(result.version).not.toHaveProperty('versionStatus');
      expect(result.version).not.toHaveProperty('createdAt');
    });
  });
});
