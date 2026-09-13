import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobVersionInput {
  jobId: bigint;
  versionNo: number;
  title: string;
  summary?: string | null;
  description: string;
  responsibilities?: string | null;
  requirements?: string | null;
  benefits?: string | null;
  employmentType?: string | null;
  workplaceType?: string | null;
  experienceMinMonths?: number | null;
  experienceMaxMonths?: number | null;
  educationMinDegree?: string | null;
  salaryMin?: Prisma.Decimal | null;
  salaryMax?: Prisma.Decimal | null;
  salaryCurrency?: string | null;
  applicationDeadline?: Date | null;
  createdByUserId: bigint;
}

export interface UpdateDraftJobVersionInput {
  title?: string;
  summary?: string | null;
  description?: string;
  responsibilities?: string | null;
  requirements?: string | null;
  benefits?: string | null;
  employmentType?: string | null;
  workplaceType?: string | null;
  experienceMinMonths?: number | null;
  experienceMaxMonths?: number | null;
  educationMinDegree?: string | null;
  salaryMin?: Prisma.Decimal | null;
  salaryMax?: Prisma.Decimal | null;
  salaryCurrency?: string | null;
  applicationDeadline?: Date | null;
}

export interface PublicJobVersionsQuery {
  q?: string;
  companyId?: string;
  industryId?: string;
  location?: string;
  employmentType?: string;
  workplaceType?: string;
  skillId?: string;
  experienceMinMonths?: number;
  experienceMaxMonths?: number;
  salaryCurrency?: string;
  salaryMin?: number;
  sort?: 'latest' | 'oldest';
  now: Date;
  skip: number;
  take: number;
}

export interface CandidateRecommendationJobQuery {
  candidateProfileId: bigint;
  employmentType?: string;
  workplaceType?: string;
  location?: string;
  industryId?: string;
  now: Date;
  take: number;
}

export interface RelatedPublicJobsQuery {
  excludeJobId: bigint;
  skillIds: bigint[];
  industryIds: bigint[];
  locationTerms: string[];
  workplaceType?: string | null;
  now: Date;
  take: number;
}

@Injectable()
export class JobVersionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findUnique({ where: { id } });
  }

  findByJobAndId(jobId: bigint, id: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findFirst({ where: { id, jobId } });
  }

  findByJobAndPublicId(
    jobId: bigint,
    publicId: string,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.findFirst({ where: { publicId, jobId } });
  }

  findByJobId(jobId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findMany({
      where: { jobId },
      orderBy: { versionNo: 'desc' },
    });
  }

  findLatestByJobId(jobId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findFirst({
      where: { jobId },
      orderBy: { versionNo: 'desc' },
    });
  }

  findLatestDraftByJobId(jobId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findFirst({
      where: { jobId, versionStatus: 'DRAFT' },
      orderBy: { versionNo: 'desc' },
    });
  }

  findPublishedById(id: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findFirst({
      where: { id, versionStatus: 'PUBLISHED', publishedAt: { not: null } },
    });
  }

  findByIdWithSkills(id: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findUnique({
      where: { id },
      include: {
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
    });
  }

  findByIds(ids: bigint[], db: DbClient = this.prisma) {
    if (ids.length === 0)
      return db.jobVersion.findMany({ where: { id: { in: [] } } });
    return db.jobVersion.findMany({ where: { id: { in: ids } } });
  }

  findDraftsByJobIds(jobIds: bigint[], db: DbClient = this.prisma) {
    if (jobIds.length === 0)
      return db.jobVersion.findMany({ where: { jobId: { in: [] } } });

    return db.jobVersion.findMany({
      where: { jobId: { in: jobIds }, versionStatus: 'DRAFT' },
      orderBy: [{ jobId: 'asc' }, { versionNo: 'desc' }],
    });
  }

  findByJobAndIdWithSkills(
    jobId: bigint,
    id: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.findFirst({
      where: { id, jobId },
      include: {
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
    });
  }

  findLatestDraftByJobIdWithSkills(jobId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findFirst({
      where: { jobId, versionStatus: 'DRAFT' },
      include: {
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
      orderBy: { versionNo: 'desc' },
    });
  }

  findByJobAndOptionalIdWithSkills(
    jobId: bigint,
    id: bigint | null,
    db: DbClient = this.prisma,
  ) {
    if (!id) {
      return db.jobVersion.findFirst({
        where: { id: { equals: undefined }, jobId },
        include: {
          skills: {
            include: { skill: true },
            orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
          },
        },
      });
    }

    return this.findByJobAndIdWithSkills(jobId, id, db);
  }

  findPublicCurrentVersions(
    query: PublicJobVersionsQuery,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.findMany({
      where: this.createPublicWhere(query),
      include: {
        job: { include: { company: true } },
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
      orderBy:
        query.sort === 'oldest'
          ? [{ publishedAt: 'asc' }, { createdAt: 'asc' }]
          : [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      skip: query.skip,
      take: query.take,
    });
  }

  findPublishedByJobAndIdWithSkills(
    jobId: bigint,
    id: bigint,
    now: Date = new Date(),
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.findFirst({
      where: {
        id,
        jobId,
        versionStatus: 'PUBLISHED',
        publishedAt: { not: null },
        OR: [
          { applicationDeadline: null },
          { applicationDeadline: { gt: now } },
        ],
      },
      include: {
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
    });
  }

  countPublicCurrentVersions(
    query: PublicJobVersionsQuery,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.count({
      where: this.createPublicWhere(query),
    });
  }

  findRelatedPublicCurrentVersions(
    query: RelatedPublicJobsQuery,
    db: DbClient = this.prisma,
  ) {
    const signals: Prisma.JobVersionWhereInput[] = [];
    if (query.skillIds.length > 0)
      signals.push({ skills: { some: { skillId: { in: query.skillIds } } } });
    if (query.industryIds.length > 0) {
      signals.push({
        job: {
          company: {
            industries: { some: { industryId: { in: query.industryIds } } },
          },
        },
      });
    }
    if (query.locationTerms.length > 0) {
      signals.push({
        locations: {
          some: {
            OR: query.locationTerms.flatMap((term) => [
              { displayName: { contains: term, mode: 'insensitive' as const } },
              { city: { contains: term, mode: 'insensitive' as const } },
              { region: { contains: term, mode: 'insensitive' as const } },
            ]),
          },
        },
      });
    }
    if (query.workplaceType)
      signals.push({ workplaceType: query.workplaceType });
    const base = this.createPublicWhere({
      now: query.now,
      skip: 0,
      take: query.take,
    });
    return db.jobVersion.findMany({
      where: {
        ...base,
        jobId: { not: query.excludeJobId },
        ...(signals.length > 0
          ? {
              AND: [
                ...(Array.isArray(base.AND)
                  ? base.AND
                  : base.AND
                    ? [base.AND]
                    : []),
                { OR: signals },
              ],
            }
          : {}),
      },
      include: {
        job: { include: { company: { include: { industries: true } } } },
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
        },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: query.take,
    });
  }

  findCandidateRecommendationVersions(
    query: CandidateRecommendationJobQuery,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.findMany({
      where: this.createCandidateRecommendationWhere(query),
      include: {
        job: {
          include: {
            company: {
              include: {
                industries: {
                  include: { industry: true },
                  orderBy: { ordinal: 'asc' },
                },
              },
            },
          },
        },
        locations: { orderBy: { ordinal: 'asc' } },
        skills: {
          include: { skill: true },
          orderBy: [
            { isRequired: 'desc' },
            { importance: 'desc' },
            { skillId: 'asc' },
          ],
        },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: query.take,
    });
  }

  countCandidateRecommendationVersions(
    query: CandidateRecommendationJobQuery,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.count({
      where: this.createCandidateRecommendationWhere(query),
    });
  }

  async getNextVersionNo(
    jobId: bigint,
    db: DbClient = this.prisma,
  ): Promise<number> {
    const latest = await db.jobVersion.findFirst({
      where: { jobId },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });

    return (latest?.versionNo ?? 0) + 1;
  }

  create(input: CreateJobVersionInput, db: DbClient = this.prisma) {
    return db.jobVersion.create({
      data: {
        jobId: input.jobId,
        versionNo: input.versionNo,
        versionStatus: 'DRAFT',
        title: input.title,
        summary: input.summary ?? null,
        description: input.description,
        responsibilities: input.responsibilities ?? null,
        requirements: input.requirements ?? null,
        benefits: input.benefits ?? null,
        employmentType: input.employmentType ?? null,
        workplaceType: input.workplaceType ?? null,
        experienceMinMonths: input.experienceMinMonths ?? null,
        experienceMaxMonths: input.experienceMaxMonths ?? null,
        educationMinDegree: input.educationMinDegree ?? null,
        salaryMin: input.salaryMin ?? null,
        salaryMax: input.salaryMax ?? null,
        salaryCurrency: input.salaryCurrency ?? null,
        applicationDeadline: input.applicationDeadline ?? null,
        createdByUserId: input.createdByUserId,
      },
    });
  }

  updateDraft(
    id: bigint,
    input: UpdateDraftJobVersionInput,
    db: DbClient = this.prisma,
  ) {
    return db.jobVersion.updateMany({
      where: { id, versionStatus: 'DRAFT' },
      data: input,
    });
  }

  publishDraft(id: bigint, publishedAt: Date, db: DbClient = this.prisma) {
    return db.jobVersion.updateMany({
      where: { id, versionStatus: 'DRAFT', publishedAt: null },
      data: { versionStatus: 'PUBLISHED', publishedAt },
    });
  }

  private createPublicWhere(
    query: PublicJobVersionsQuery,
  ): Prisma.JobVersionWhereInput {
    const location = query.location?.trim();
    return {
      versionStatus: 'PUBLISHED',
      publishedAt: { not: null },
      job: {
        status: 'PUBLISHED',
        deletedAt: null,
        company: {
          ...(query.companyId ? { publicId: query.companyId } : {}),
          status: 'ACTIVE',
          deletedAt: null,
          ...(query.industryId
            ? {
                industries: {
                  some: {
                    industry: { publicId: query.industryId, isActive: true },
                  },
                },
              }
            : {}),
        },
      },
      jobs_jobs_current_published_version_id_idTojob_versions: {
        some: {
          status: 'PUBLISHED',
          deletedAt: null,
          company: { status: 'ACTIVE', deletedAt: null },
        },
      },
      AND: [
        {
          OR: [
            { applicationDeadline: null },
            { applicationDeadline: { gt: query.now } },
          ],
        },
        ...(query.q
          ? [
              {
                OR: [
                  {
                    title: { contains: query.q, mode: 'insensitive' as const },
                  },
                  {
                    summary: {
                      contains: query.q,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    description: {
                      contains: query.q,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    requirements: {
                      contains: query.q,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    job: {
                      company: {
                        name: {
                          contains: query.q,
                          mode: 'insensitive' as const,
                        },
                      },
                    },
                  },
                ],
              },
            ]
          : []),
        ...(location
          ? [
              {
                locations: {
                  some: {
                    OR: [
                      {
                        displayName: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        city: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        region: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      { countryCode: { equals: location.toUpperCase() } },
                    ],
                  },
                },
              },
            ]
          : []),
      ],
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.workplaceType ? { workplaceType: query.workplaceType } : {}),
      ...(query.skillId
        ? { skills: { some: { skill: { publicId: query.skillId } } } }
        : {}),
      ...(query.experienceMinMonths !== undefined ||
      query.experienceMaxMonths !== undefined
        ? {
            experienceMinMonths: {
              ...(query.experienceMinMonths !== undefined
                ? { gte: query.experienceMinMonths }
                : {}),
              ...(query.experienceMaxMonths !== undefined
                ? { lte: query.experienceMaxMonths }
                : {}),
            },
          }
        : {}),
      ...(query.salaryCurrency ? { salaryCurrency: query.salaryCurrency } : {}),
      ...(query.salaryMin !== undefined
        ? { salaryMin: { gte: query.salaryMin } }
        : {}),
    };
  }

  private createCandidateRecommendationWhere(
    query: CandidateRecommendationJobQuery,
  ): Prisma.JobVersionWhereInput {
    const location = query.location?.trim();
    return {
      versionStatus: 'PUBLISHED',
      publishedAt: { not: null },
      job: {
        status: 'PUBLISHED',
        deletedAt: null,
        applications: {
          none: { candidateProfileId: query.candidateProfileId },
        },
        company: {
          status: 'ACTIVE',
          deletedAt: null,
          ...(query.industryId
            ? {
                industries: {
                  some: {
                    industry: { publicId: query.industryId, isActive: true },
                  },
                },
              }
            : {}),
        },
      },
      jobs_jobs_current_published_version_id_idTojob_versions: {
        some: {
          status: 'PUBLISHED',
          deletedAt: null,
          company: { status: 'ACTIVE', deletedAt: null },
        },
      },
      AND: [
        {
          OR: [
            { applicationDeadline: null },
            { applicationDeadline: { gt: query.now } },
          ],
        },
        ...(location
          ? [
              {
                locations: {
                  some: {
                    OR: [
                      {
                        displayName: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        city: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      {
                        region: {
                          contains: location,
                          mode: 'insensitive' as const,
                        },
                      },
                      { countryCode: { equals: location.toUpperCase() } },
                    ],
                  },
                },
              },
            ]
          : []),
      ],
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.workplaceType ? { workplaceType: query.workplaceType } : {}),
    };
  }
}
