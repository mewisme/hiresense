import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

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
  industryId?: string;
  location?: string;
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

  findPublicPage(query: PublicCompaniesQuery, db: DbClient = this.prisma) {
    return db.company.findMany({
      where: this.createPublicCompanyWhere(query, true),
      include: {
        industries: {
          include: { industry: true },
          orderBy: { ordinal: 'asc' },
        },
        _count: {
          select: { jobs: { where: this.createPublicJobWhere(query.now) } },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    });
  }

  countPublic(query: PublicCompaniesQuery, db: DbClient = this.prisma) {
    return db.company.count({
      where: this.createPublicCompanyWhere(query, true),
    });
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
        _count: { select: { jobs: { where: this.createPublicJobWhere(now) } } },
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
      ...(query.industryId
        ? {
            industries: {
              some: {
                industry: { publicId: query.industryId, isActive: true },
              },
            },
          }
        : {}),
      ...(query.location
        ? {
            headquartersAddress: {
              contains: query.location,
              mode: 'insensitive',
            },
          }
        : {}),
      ...(requireJobs
        ? { jobs: { some: this.createPublicJobWhere(query.now) } }
        : {}),
    };
  }

  private createPublicJobWhere(now: Date): Prisma.JobWhereInput {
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
        },
      },
    };
  }
}
