import { Injectable } from '@nestjs/common';

import { Prisma } from '../../../generated/prisma/client';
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
    if (!this.needsActiveJobCount(query)) {
      return db.company.findMany({
        where: this.createPublicCompanyWhere(query, true),
        include,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.take,
      });
    }
    const ids = await db.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
      SELECT c.id
      FROM companies c
      ${this.publicCompaniesWhereSql(query)}
      ORDER BY c.name ASC, c.id ASC
      LIMIT ${query.take ?? null}::bigint
      OFFSET ${query.skip ?? 0}::bigint
    `);
    if (ids.length === 0) return [];
    const rows = await db.company.findMany({
      where: { id: { in: ids.map((row) => row.id) } },
      include,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((row) => {
      const company = byId.get(row.id);
      return company ? [company] : [];
    });
  }

  async countPublic(query: PublicCompaniesQuery, db: DbClient = this.prisma) {
    if (!this.needsActiveJobCount(query)) {
      return db.company.count({
        where: this.createPublicCompanyWhere(query, true),
      });
    }
    const rows = await db.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count
      FROM companies c
      ${this.publicCompaniesWhereSql(query)}
    `);
    return Number(rows[0]?.count ?? 0n);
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

  /** 0 or 1 is already implied by the "has an open job" requirement. */
  private needsActiveJobCount(query: PublicCompaniesQuery): boolean {
    return query.minActiveJobs != null && query.minActiveJobs >= 2;
  }

  private publicCompaniesWhereSql(query: PublicCompaniesQuery): Prisma.Sql {
    const openJob = Prisma.sql`
      j.status = 'PUBLISHED'
      AND j.deleted_at IS NULL
      AND jv.version_status = 'PUBLISHED'
      AND jv.published_at IS NOT NULL
      AND (jv.application_deadline IS NULL OR jv.application_deadline > ${query.now})`;
    const conditions: Prisma.Sql[] = [
      Prisma.sql`c.status = 'ACTIVE'`,
      Prisma.sql`c.deleted_at IS NULL`,
    ];
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      conditions.push(
        Prisma.sql`(c.name ILIKE ${pattern} OR c.description ILIKE ${pattern})`,
      );
    }
    if (query.industryId && query.industryId.length > 0) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM company_industries ci
        JOIN industries i ON i.id = ci.industry_id AND i.is_active = TRUE
        WHERE ci.company_id = c.id AND i.public_id IN (${Prisma.join(query.industryId)}))`);
    }
    if (query.sizeMin != null)
      conditions.push(Prisma.sql`c.company_size_min >= ${query.sizeMin}`);
    if (query.sizeMax != null)
      conditions.push(Prisma.sql`c.company_size_max <= ${query.sizeMax}`);
    if (query.locationId) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM jobs j
        JOIN job_versions jv ON jv.id = j.current_published_version_id AND jv.job_id = j.id
        WHERE j.company_id = c.id AND ${openJob}
          AND EXISTS (
            SELECT 1 FROM job_version_locations jvl
            JOIN locations l ON l.id = jvl.province_id OR l.id = jvl.ward_id
            WHERE jvl.job_version_id = jv.id AND l.public_id = ${query.locationId}))`);
    }
    conditions.push(Prisma.sql`(
      SELECT COUNT(*) FROM jobs j
      JOIN job_versions jv ON jv.id = j.current_published_version_id AND jv.job_id = j.id
      WHERE j.company_id = c.id AND ${openJob}
    ) >= ${query.minActiveJobs ?? 0}`);
    return Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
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
