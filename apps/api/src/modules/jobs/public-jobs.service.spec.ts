import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';
import { PublicJobsService } from './public-jobs.service';

interface MockCompany {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  websiteUrl: string | null;
  companySizeMin: number | null;
  companySizeMax: number | null;
  status: string;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  industries: Array<{
    companyId: string;
    industryId: string;
    ordinal: number;
    createdAt: Date;
  }>;
}

interface MockJob {
  id: string;
  companyId: string;
  createdByUserId: string;
  slug: string;
  status: string;
  currentPublishedVersionId: string | null;
  firstPublishedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  company: MockCompany;
}

interface MockSkill {
  id: string;
  jobVersionId: string;
  skillId: string;
  importance: number;
  isRequired: boolean;
  weight: Prisma.Decimal;
  minExperienceMonths: number | null;
  createdAt: Date;
  skill: { id: string; name: string };
}

interface MockJobVersion {
  id: string;
  jobId: string;
  versionNo: number;
  versionStatus: string;
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  benefits: string[];
  employmentType: string | null;
  workplaceType: string | null;
  experienceMinMonths: number | null;
  experienceMaxMonths: number | null;
  educationMinDegree: string | null;
  salaryMin: Prisma.Decimal | null;
  salaryMax: Prisma.Decimal | null;
  salaryCurrency: string | null;
  createdByUserId: string;
  publishedAt: Date | null;
  createdAt: Date;
  skills: MockSkill[];
  locations: Array<{ city: string | null; region: string | null }>;
  job: MockJob;
}

interface PublicVersionQuery {
  q?: string;
  companyId?: string;
  industryId?: string;
  locationId?: string;
  employmentType?: string;
  workplaceType?: string;
  skillId?: string;
  now: Date;
  skip: number;
  take: number;
}

const companyId = '0198c8e8-0000-7000-8000-000000000001';
const userId = '0198c8e8-0000-7000-8000-000000000002';
const jobId = '0198c8e8-0000-7000-8000-000000000010';
const publishedVersionId = '0198c8e8-0000-7000-8000-000000000020';
const draftVersionId = '0198c8e8-0000-7000-8000-000000000021';
const skillId = '0198c8e8-0000-7000-8000-000000000030';
const industryId = '0198c8e8-0000-7000-8000-000000000040';

function company(overrides: Partial<MockCompany> = {}): MockCompany {
  return {
    id: companyId,
    name: 'HireSense Company',
    slug: 'hiresense-company',
    description: 'Software company',
    websiteUrl: 'https://example.com',
    companySizeMin: 10,
    companySizeMax: 50,
    status: 'ACTIVE',
    createdByUserId: userId,
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    updatedAt: new Date('2026-08-16T00:00:00.000Z'),
    deletedAt: null,
    industries: [],
    ...overrides,
  };
}

function job(overrides: Partial<MockJob> = {}): MockJob {
  return {
    id: jobId,
    companyId,
    createdByUserId: userId,
    slug: 'backend-developer-12345678',
    status: 'PUBLISHED',
    currentPublishedVersionId: publishedVersionId,
    firstPublishedAt: new Date('2026-08-16T01:00:00.000Z'),
    closedAt: null,
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    updatedAt: new Date('2026-08-16T01:00:00.000Z'),
    deletedAt: null,
    company: company(),
    ...overrides,
  };
}

function skill(overrides: Partial<MockSkill> = {}): MockSkill {
  return {
    id: '0198c8e8-0000-7000-8000-000000000031',
    jobVersionId: publishedVersionId,
    skillId,
    importance: 5,
    isRequired: true,
    weight: new Prisma.Decimal('1'),
    minExperienceMonths: 12,
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    skill: { id: skillId, name: 'NestJS' },
    ...overrides,
  };
}

function version(overrides: Partial<MockJobVersion> = {}): MockJobVersion {
  return {
    id: publishedVersionId,
    jobId,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    title: 'Backend Developer',
    summary: 'Backend position',
    description: 'Develop backend services.',
    responsibilities: null,
    benefits: [],
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: 12,
    experienceMaxMonths: 36,
    educationMinDegree: null,
    salaryMin: new Prisma.Decimal('15000000'),
    salaryMax: new Prisma.Decimal('30000000'),
    salaryCurrency: 'VND',
    createdByUserId: userId,
    publishedAt: new Date('2026-08-16T01:00:00.000Z'),
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    skills: [skill()],
    locations: [],
    job: job(),
    ...overrides,
  };
}

function createMocks() {
  const findPublicPublishedByPublicId =
    jest.fn<(id: string) => Promise<MockJob | null>>();
  const findPublicCurrentVersions =
    jest.fn<(query: PublicVersionQuery) => Promise<MockJobVersion[]>>();
  const countPublicCurrentVersions =
    jest.fn<(query: PublicVersionQuery) => Promise<number>>();
  const findPublishedByJobAndIdWithSkills =
    jest.fn<
      (jobId: string, versionId: string) => Promise<MockJobVersion | null>
    >();
  const findRelatedPublicCurrentVersions =
    jest.fn<JobVersionsRepository['findRelatedPublicCurrentVersions']>();
  findPublicPublishedByPublicId.mockImplementation(async () => job());
  findPublicCurrentVersions.mockImplementation(async () => [version()]);
  countPublicCurrentVersions.mockImplementation(async () => 1);
  findPublishedByJobAndIdWithSkills.mockImplementation(async () => version());
  findRelatedPublicCurrentVersions.mockResolvedValue([]);

  const jobsRepository = {
    findPublicPublishedByPublicId,
  } as unknown as JobsRepository;
  const jobVersionsRepository = {
    findPublicCurrentVersions,
    countPublicCurrentVersions,
    findPublishedByJobAndIdWithSkills,
    findRelatedPublicCurrentVersions,
  } as unknown as JobVersionsRepository;
  const service = new PublicJobsService(jobsRepository, jobVersionsRepository);
  return {
    service,
    mocks: {
      findPublicPublishedByPublicId,
      findPublicCurrentVersions,
      countPublicCurrentVersions,
      findPublishedByJobAndIdWithSkills,
      findRelatedPublicCurrentVersions,
    },
  };
}

describe('PublicJobsService', () => {
  describe('list', () => {
    it('returns an empty paginated result directly from the public version query', async () => {
      const { service, mocks } = createMocks();
      mocks.findPublicCurrentVersions.mockImplementation(async () => []);
      mocks.countPublicCurrentVersions.mockImplementation(async () => 0);
      await expect(service.list({ page: 1, limit: 20 })).resolves.toEqual({
        items: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      });
      expect(mocks.findPublicCurrentVersions).toHaveBeenCalledTimes(1);
      expect(mocks.countPublicCurrentVersions).toHaveBeenCalledTimes(1);
    });

    it('forwards public search and structured filters into one DB-side query', async () => {
      const { service, mocks } = createMocks();
      await service.list({
        q: 'backend',
        companyId,
        industryId: [industryId],
        locationId: 'AbCdEfGhIjKl',
        employmentType: 'FULL_TIME',
        workplaceType: 'HYBRID',
        skillId: [skillId],
        experienceMinMonths: 13,
        experienceMaxMonths: 24,
        salaryCurrency: 'VND',
        salaryMin: 20_000_000,
        sort: 'oldest',
        page: 2,
        limit: 10,
      });
      expect(mocks.findPublicCurrentVersions).toHaveBeenCalledWith({
        q: 'backend',
        companyId,
        industryId: [industryId],
        locationId: 'AbCdEfGhIjKl',
        employmentType: 'FULL_TIME',
        workplaceType: 'HYBRID',
        skillId: [skillId],
        experienceMinMonths: 13,
        experienceMaxMonths: 24,
        salaryCurrency: 'VND',
        salaryMin: 20_000_000,
        sort: 'oldest',
        now: expect.any(Date),
        skip: 10,
        take: 10,
      });
      expect(mocks.countPublicCurrentVersions).toHaveBeenCalledWith({
        q: 'backend',
        companyId,
        industryId: [industryId],
        locationId: 'AbCdEfGhIjKl',
        employmentType: 'FULL_TIME',
        workplaceType: 'HYBRID',
        skillId: [skillId],
        experienceMinMonths: 13,
        experienceMaxMonths: 24,
        salaryCurrency: 'VND',
        salaryMin: 20_000_000,
        sort: 'oldest',
        now: expect.any(Date),
        skip: 10,
        take: 10,
      });
    });

    it('pairs each current public version with the job loaded in the same query', async () => {
      const { service, mocks } = createMocks();
      const secondJob = job({
        id: '0198c8e8-0000-7000-8000-000000000011',
        slug: 'frontend-developer-12345678',
        currentPublishedVersionId: '0198c8e8-0000-7000-8000-000000000022',
      });
      const secondVersion = version({
        id: secondJob.currentPublishedVersionId ?? '',
        jobId: secondJob.id,
        title: 'Frontend Developer',
        skills: [],
        job: secondJob,
      });
      mocks.findPublicCurrentVersions.mockImplementation(async () => [
        secondVersion,
        version(),
      ]);
      mocks.countPublicCurrentVersions.mockImplementation(async () => 2);
      const result = await service.list({ page: 1, limit: 20 });
      expect(result.items[0]?.job).toBe(secondJob);
      expect(result.items[0]?.version).toBe(secondVersion);
      expect(result.items[1]?.job.id).toBe(jobId);
    });

    it('calculates pagination from the DB count', async () => {
      const { service, mocks } = createMocks();
      mocks.countPublicCurrentVersions.mockImplementation(async () => 53);
      const result = await service.list({ page: 3, limit: 10 });
      expect(mocks.findPublicCurrentVersions).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
      expect(result.pagination).toEqual({
        page: 3,
        limit: 10,
        total: 53,
        totalPages: 6,
      });
    });

    it('rejects an inverted experience range before querying the database', async () => {
      const { service, mocks } = createMocks();
      await expect(
        service.list({
          page: 1,
          limit: 20,
          experienceMinMonths: 36,
          experienceMaxMonths: 12,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mocks.findPublicCurrentVersions).not.toHaveBeenCalled();
      expect(mocks.countPublicCurrentVersions).not.toHaveBeenCalled();
    });

    it('requires a currency when filtering by minimum salary', async () => {
      const { service, mocks } = createMocks();
      await expect(
        service.list({ page: 1, limit: 20, salaryMin: 20_000_000 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mocks.findPublicCurrentVersions).not.toHaveBeenCalled();
      expect(mocks.countPublicCurrentVersions).not.toHaveBeenCalled();
    });
  });

  describe('getDetail', () => {
    it('loads exactly the version referenced by currentPublishedVersionId', async () => {
      const { service, mocks } = createMocks();
      const publicJob = job({ currentPublishedVersionId: publishedVersionId });
      mocks.findPublicPublishedByPublicId.mockImplementation(
        async () => publicJob,
      );
      mocks.findPublishedByJobAndIdWithSkills.mockImplementation(
        async (receivedJobId, versionId) => {
          expect(receivedJobId).toBe(jobId);
          expect(versionId).toBe(publishedVersionId);
          expect(versionId).not.toBe(draftVersionId);
          return version({
            id: publishedVersionId,
            versionNo: 1,
            title: 'Published v1',
          });
        },
      );
      const result = await service.getDetail(jobId);
      expect(mocks.findPublicPublishedByPublicId).toHaveBeenCalledWith(jobId);
      expect(mocks.findPublishedByJobAndIdWithSkills).toHaveBeenCalledWith(
        jobId,
        publishedVersionId,
        expect.any(Date),
      );
      expect(result.version.id).toBe(publishedVersionId);
      expect(result.version.versionNo).toBe(1);
    });

    it('returns NotFound when the job is not public', async () => {
      const { service, mocks } = createMocks();
      mocks.findPublicPublishedByPublicId.mockImplementation(async () => null);
      await expect(service.getDetail(jobId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mocks.findPublishedByJobAndIdWithSkills).not.toHaveBeenCalled();
    });

    it('returns NotFound when currentPublishedVersionId is null', async () => {
      const { service, mocks } = createMocks();
      mocks.findPublicPublishedByPublicId.mockImplementation(async () =>
        job({ currentPublishedVersionId: null }),
      );
      await expect(service.getDetail(jobId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mocks.findPublishedByJobAndIdWithSkills).not.toHaveBeenCalled();
    });

    it('returns NotFound when the referenced published version cannot be loaded', async () => {
      const { service, mocks } = createMocks();
      mocks.findPublishedByJobAndIdWithSkills.mockImplementation(
        async () => null,
      );
      await expect(service.getDetail(jobId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('getRelated', () => {
    it('builds a bounded generic related-job query from public job signals', async () => {
      const { service, mocks } = createMocks();
      const sourceJob = job({
        company: company({
          industries: [
            {
              companyId,
              industryId: '0198c8e8-0000-7000-8000-000000000040',
              ordinal: 0,
              createdAt: new Date('2026-08-16T00:00:00.000Z'),
            },
          ],
        }),
      });
      mocks.findPublicPublishedByPublicId.mockResolvedValue(sourceJob);
      mocks.findRelatedPublicCurrentVersions.mockResolvedValue([]);

      await expect(service.getRelated(jobId, 8)).resolves.toEqual([]);
      expect(mocks.findRelatedPublicCurrentVersions).toHaveBeenCalledWith({
        excludeJobId: jobId,
        skillIds: [skillId],
        industryIds: ['0198c8e8-0000-7000-8000-000000000040'],
        locationTerms: [],
        workplaceType: 'HYBRID',
        now: expect.any(Date),
        take: 96,
      });
    });
  });
});
