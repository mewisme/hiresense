import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

import { jobLocationWhere } from '../../jobs/repositories/job-version-location.include';

type DbClient = PrismaService | Prisma.TransactionClient;

export type CompanyWithIndustries = Prisma.CompanyGetPayload<{
  include: { industries: { include: { industry: true } } };
}>;
export type CompanyForAccess = CompanyWithIndustries &
  Prisma.CompanyGetPayload<{
    include: { memberships: true };
  }>;

export interface CreateCompanyInput {
  name: string;
  slug: string;

  description?: string | null;
  websiteUrl?: string | null;
  headquartersAddress?: string | null;

  companySizeMin?: number | null;
  companySizeMax?: number | null;

  createdByUserId: bigint;
}

export interface UpdateCompanyInput {
  name?: string;
  description?: string | null;
  websiteUrl?: string | null;
  headquartersAddress?: string | null;
  companySizeMin?: number | null;
  companySizeMax?: number | null;
}

export interface PublicCompaniesQuery {
  q?: string;
  industryId?: string[];
  locationId?: string;
  sizeMin?: number;
  sizeMax?: number;
  minActiveJobs?: number;
  now: Date;
  skip?: number;
  take?: number;
}

@Injectable()
export class CompaniesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: {
        id,
      },
    });
  }

  findBySlug(slug: string, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: {
        slug,
      },
    });
  }

  findByIdWithIndustries(id: bigint, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: { id },
      include: {
        industries: {
          include: { industry: true },
          orderBy: { ordinal: 'asc' },
        },
      },
    });
  }

  findForAccess(
    companyPublicId: string,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.company.findFirst({
      where: { publicId: companyPublicId, deletedAt: null },
      include: {
        industries: {
          include: { industry: true },
          orderBy: { ordinal: 'asc' },
        },
        memberships: { where: { userId, status: 'ACTIVE' } },
      },
    });
  }

  async findPublicPage(
    query: PublicCompaniesQuery,
    db: DbClient = this.prisma,
  ) {
    const include = {
      industries: {
        include: { industry: true },
        orderBy: { ordinal: 'asc' as const },
      },
      logoFile: { select: { sha256: true } },
      _count: {
        select: { jobs: { where: this.createPublicJobWhere(query.now) } },
      },
    };
    if (query.minActiveJobs == null) {
      return db.company.findMany({
        where: this.createPublicCompanyWhere(query, true),
        include,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.take,
      });
    }
    const all = await db.company.findMany({
      where: this.createPublicCompanyWhere(query, true),
      include,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const filtered = all.filter(
      (company) => company._count.jobs >= query.minActiveJobs!,
    );
    return filtered.slice(
      query.skip ?? 0,
      (query.skip ?? 0) + (query.take ?? filtered.length),
    );
  }

  async countPublic(query: PublicCompaniesQuery, db: DbClient = this.prisma) {
    if (query.minActiveJobs == null) {
      return db.company.count({
        where: this.createPublicCompanyWhere(query, true),
      });
    }
    const rows = await db.company.findMany({
      where: this.createPublicCompanyWhere(query, true),
      select: {
        _count: {
          select: { jobs: { where: this.createPublicJobWhere(query.now) } },
        },
      },
    });
    return rows.filter((row) => row._count.jobs >= query.minActiveJobs!).length;
  }

  findPublicByPublicId(
    publicId: string,
    now: Date,
    db: DbClient = this.prisma,
  ) {
    return db.company.findFirst({
      where: { publicId, status: 'ACTIVE', deletedAt: null },
      include: {
        industries: {
          include: { industry: true },
          orderBy: { ordinal: 'asc' },
        },
        logoFile: { select: { sha256: true } },
        _count: { select: { jobs: { where: this.createPublicJobWhere(now) } } },
      },
    });
  }

  findPublicLogo(publicId: string, db: DbClient = this.prisma) {
    return db.company.findFirst({
      where: { publicId, status: 'ACTIVE', deletedAt: null },
      select: {
        logoFileObjectId: true,
        logoFile: { select: { sha256: true } },
      },
    });
  }

  create(input: CreateCompanyInput, db: DbClient = this.prisma) {
    return db.company.create({
      data: {
        name: input.name,

        slug: input.slug,

        description: input.description,

        websiteUrl: input.websiteUrl,

        headquartersAddress: input.headquartersAddress,

        companySizeMin: input.companySizeMin,

        companySizeMax: input.companySizeMax,

        createdByUserId: input.createdByUserId,

        status: 'ACTIVE',
      },
    });
  }

  update(id: bigint, input: UpdateCompanyInput, db: DbClient = this.prisma) {
    return db.company.update({
      where: { id },
      data: { ...input, updatedAt: new Date() },
    });
  }

  private createPublicCompanyWhere(
    query: PublicCompaniesQuery,
    requireJobs: boolean,
  ): Prisma.CompanyWhereInput {
    return {
      status: 'ACTIVE',
      deletedAt: null,
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { description: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.industryId && query.industryId.length > 0
        ? {
            industries: {
              some: {
                industry: {
                  publicId: { in: query.industryId },
                  isActive: true,
                },
              },
            },
          }
        : {}),
      ...(query.sizeMin != null
        ? { companySizeMin: { gte: query.sizeMin } }
        : {}),
      ...(query.sizeMax != null
        ? { companySizeMax: { lte: query.sizeMax } }
        : {}),
      ...(requireJobs || query.locationId
        ? {
            jobs: {
              some: this.createPublicJobWhere(query.now, query.locationId),
            },
          }
        : {}),
    };
  }

  private createPublicJobWhere(
    now: Date,
    locationId?: string,
  ): Prisma.JobWhereInput {
    return {
      status: 'PUBLISHED',
      deletedAt: null,
      currentPublishedVersionId: { not: null },
      job_versions_jobs_current_published_version_id_idTojob_versions: {
        is: {
          versionStatus: 'PUBLISHED',
          publishedAt: { not: null },
          OR: [
            { applicationDeadline: null },
            { applicationDeadline: { gt: now } },
          ],
          ...(locationId ? jobLocationWhere(locationId) : {}),
        },
      },
    };
  }
}
