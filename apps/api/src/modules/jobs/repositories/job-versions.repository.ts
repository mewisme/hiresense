import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { joinLines } from '../../../common/utils/lines';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { HARD_JOB_VERSION_SKILL_WHERE } from '../../skills/skill-kind';

import {
  publicJobCompanyInclude,
  publicJobVersionInclude,
} from './public-job-version.include';

import {
  jobLocationWhere,
  jobVersionLocationInclude,
} from './job-version-location.include';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobVersionInput {
  jobId: bigint;
  versionNo: number;
  title: string;
  summary?: string | null;
  description: string;
  responsibilities?: string | null;
  requirements?: string[];
  benefits?: string[];
  softSkills?: string[];
  employmentType?: string | null;
  workplaceType?: string | null;
  experienceMinMonths?: number | null;
  experienceMaxMonths?: number | null;
  educationMinDegree?: string | null;
  salaryMin?: Prisma.Decimal | null;
  salaryMax?: Prisma.Decimal | null;
  salaryCurrency?: string | null;
  applicationDeadline?: Date | null;
  seniorityLevel?: string | null;
  seniorityLabel?: string | null;
  openings?: number | null;
  genderRequirement?: string | null;
  ageMin?: number | null;
  ageMax?: number | null;
  requirementTags?: string[];
  salaryNegotiable?: boolean;
  salaryPeriod?: string | null;
  salaryBasis?: string | null;
  workingTime?: string[];
  howToApply?: string[];
  managementExperienceMonths?: number | null;
  createdByUserId: bigint;
}

export interface UpdateDraftJobVersionInput {
  title?: string;
  summary?: string | null;
  description?: string;
  responsibilities?: string | null;
  requirements?: string[];
  benefits?: string[];
  softSkills?: string[];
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
  industryId?: string[];
  locationId?: string;
  employmentType?: string;
  workplaceType?: string;
  skillId?: string[];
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
  locationId?: string;
  industryId?: string[];
  now: Date;
  take: number;
  versionIds?: bigint[];
}

export type RecommendationCorpusQuery = Omit<
  CandidateRecommendationJobQuery,
  'take' | 'versionIds'
>;

export interface RecommendationCorpusManifestEntry {
  jobVersionId: string;
  jobVersionPublicId: string;
  sourceHash: string;
  publishedAt: string;
}

export interface RecommendationCorpusSource {
  id: bigint;
  publicId: string;
  publishedAt: Date | null;
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  requirements: string | null;
}

const recommendationCorpusSourceSelect = {
  id: true,
  publicId: true,
  publishedAt: true,
  title: true,
  summary: true,
  description: true,
  responsibilities: true,
  requirements: true,
} satisfies Prisma.JobVersionSelect;

function toRecommendationCorpusSource(
  row: Prisma.JobVersionGetPayload<{
    select: typeof recommendationCorpusSourceSelect;
  }>,
): RecommendationCorpusSource {
  return { ...row, requirements: joinLines(row.requirements) };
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
        locations: {
          orderBy: { ordinal: 'asc' },
          include: jobVersionLocationInclude,
        },
        skills: {
          where: HARD_JOB_VERSION_SKILL_WHERE,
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
        locations: {
          orderBy: { ordinal: 'asc' },
          include: jobVersionLocationInclude,
        },
        skills: {
          where: HARD_JOB_VERSION_SKILL_WHERE,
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
        locations: {
          orderBy: { ordinal: 'asc' },
          include: jobVersionLocationInclude,
        },
        skills: {
          where: HARD_JOB_VERSION_SKILL_WHERE,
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
            where: HARD_JOB_VERSION_SKILL_WHERE,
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
        ...publicJobVersionInclude,
        job: { include: publicJobCompanyInclude },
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
      include: publicJobVersionInclude,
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
        ...publicJobVersionInclude,
        job: {
          include: {
            company: {
              include: {
                ...publicJobCompanyInclude.company.include,
                industries: true,
              },
            },
          },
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
        ...publicJobVersionInclude,
        job: {
          include: {
            company: {
              include: {
                ...publicJobCompanyInclude.company.include,
                industries: {
                  include: { industry: true },
                  orderBy: { ordinal: 'asc' },
                },
              },
            },
          },
        },
        skills: {
          where: HARD_JOB_VERSION_SKILL_WHERE,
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

  /**
   * Freeze IDs and content hashes from one snapshot, without transferring JD
   * text. The corpus is the `limit` most recently published eligible versions
   * (published_at DESC, id DESC); entries are returned ordered by id so the
   * manifest and its hash stay deterministic for a given eligible set.
   */
  async findRecommendationCorpusManifest(
    query: RecommendationCorpusQuery,
    limit: number,
  ): Promise<RecommendationCorpusManifestEntry[]> {
    return this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`;
        const eligible = await db.jobVersion.findMany({
          where: this.createCandidateRecommendationWhere(query),
          select: { id: true },
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          take: limit,
        });
        if (eligible.length === 0) return [];
        // One array parameter: the corpus size can never hit the bind limit.
        const ids = eligible.map(({ id }) => id.toString());
        // Static sorted keys and JSON string encoding exactly match recommendationHash.
        // Never strip whitespace: it is part of the authoritative source strings.
        const rows = await db.$queryRaw<
          Array<{
            jobVersionId: bigint;
            jobVersionPublicId: string;
            sourceHash: string;
            publishedAt: Date;
          }>
        >(Prisma.sql`
          SELECT v.id AS "jobVersionId", v.public_id AS "jobVersionPublicId",
                 v.published_at AS "publishedAt",
                 encode(sha256(convert_to(
                   '{"description":' || COALESCE(to_json(v.description)::text, 'null') ||
                   ',"requirements":' || COALESCE(to_json(NULLIF(array_to_string(v.requirements, E'\n'), ''))::text, 'null') ||
                   ',"responsibilities":' || COALESCE(to_json(v.responsibilities)::text, 'null') ||
                   ',"summary":' || COALESCE(to_json(v.summary)::text, 'null') ||
                   ',"title":' || COALESCE(to_json(v.title)::text, 'null') || '}',
                   'UTF8'
                 )), 'hex') AS "sourceHash"
          FROM job_versions v
          WHERE v.id = ANY(${ids}::text[]::bigint[])
          ORDER BY v.id ASC
        `);
        return rows.map((row) => ({
          ...row,
          jobVersionId: row.jobVersionId.toString(),
          publishedAt: row.publishedAt.toISOString(),
        }));
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30_000,
        maxWait: 10_000,
      },
    );
  }

  async findRecommendationCorpusPage(
    query: RecommendationCorpusQuery,
    afterId: bigint | null,
    take = 32,
    db: DbClient = this.prisma,
  ): Promise<RecommendationCorpusSource[]> {
    const rows = await db.jobVersion.findMany({
      where: {
        ...this.createCandidateRecommendationWhere(query),
        ...(afterId === null ? {} : { id: { gt: afterId } }),
      },
      select: recommendationCorpusSourceSelect,
      orderBy: { id: 'asc' },
      take,
    });
    return rows.map(toRecommendationCorpusSource);
  }

  /** Frozen sources deliberately do not reapply live eligibility during indexing. */
  async findFrozenRecommendationCorpusPage(
    versionIds: readonly bigint[],
    afterId: bigint | null,
    take = 32,
    db: DbClient = this.prisma,
  ): Promise<RecommendationCorpusSource[]> {
    const rows = await db.jobVersion.findMany({
      where: {
        id: {
          in: [...versionIds],
          ...(afterId === null ? {} : { gt: afterId }),
        },
      },
      select: recommendationCorpusSourceSelect,
      orderBy: { id: 'asc' },
      take,
    });
    return rows.map(toRecommendationCorpusSource);
  }

  findSuccessfulRecommendationIntelligence(
    sources: readonly { jobVersionId: bigint; sourceHash: string }[],
    db: DbClient = this.prisma,
  ) {
    if (sources.length === 0) return Promise.resolve([]);
    return db.jobIntelligenceRun.findMany({
      where: { status: 'SUCCEEDED', OR: [...sources] },
      select: {
        jobVersionId: true,
        status: true,
        sourceHash: true,
        rawOutput: true,
      },
      orderBy: { id: 'desc' },
      distinct: ['jobVersionId'],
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
        requirements: input.requirements ?? [],
        benefits: input.benefits ?? [],
        softSkills: input.softSkills ?? [],
        employmentType: input.employmentType ?? null,
        workplaceType: input.workplaceType ?? null,
        experienceMinMonths: input.experienceMinMonths ?? null,
        experienceMaxMonths: input.experienceMaxMonths ?? null,
        educationMinDegree: input.educationMinDegree ?? null,
        salaryMin: input.salaryMin ?? null,
        salaryMax: input.salaryMax ?? null,
        salaryCurrency: input.salaryCurrency ?? null,
        applicationDeadline: input.applicationDeadline ?? null,
        seniorityLevel: input.seniorityLevel ?? null,
        seniorityLabel: input.seniorityLabel ?? null,
        openings: input.openings ?? null,
        genderRequirement: input.genderRequirement ?? null,
        ageMin: input.ageMin ?? null,
        ageMax: input.ageMax ?? null,
        requirementTags: input.requirementTags ?? [],
        salaryNegotiable: input.salaryNegotiable ?? false,
        salaryPeriod: input.salaryPeriod ?? null,
        salaryBasis: input.salaryBasis ?? null,
        workingTime: input.workingTime ?? [],
        howToApply: input.howToApply ?? [],
        managementExperienceMonths: input.managementExperienceMonths ?? null,
        createdByUserId: input.createdByUserId,
      },
    });
  }

  /** Copies category, industry and benefit-tag rows to a new version (new IDs, same ordinals). */
  async cloneTaxonomy(
    fromJobVersionId: bigint,
    toJobVersionId: bigint,
    db: DbClient = this.prisma,
  ): Promise<void> {
    const [categories, industries, benefitTags] = await Promise.all([
      db.jobVersionCategory.findMany({
        where: { jobVersionId: fromJobVersionId },
        orderBy: { ordinal: 'asc' },
      }),
      db.jobVersionIndustry.findMany({
        where: { jobVersionId: fromJobVersionId },
        orderBy: { ordinal: 'asc' },
      }),
      db.jobVersionBenefitTag.findMany({
        where: { jobVersionId: fromJobVersionId },
        orderBy: { ordinal: 'asc' },
      }),
    ]);
    if (categories.length > 0)
      await db.jobVersionCategory.createMany({
        data: categories.map((item) => ({
          jobVersionId: toJobVersionId,
          ordinal: item.ordinal,
          level1CategoryId: item.level1CategoryId,
          level2CategoryId: item.level2CategoryId,
          level3CategoryId: item.level3CategoryId,
        })),
      });
    if (industries.length > 0)
      await db.jobVersionIndustry.createMany({
        data: industries.map((item) => ({
          jobVersionId: toJobVersionId,
          industryId: item.industryId,
          ordinal: item.ordinal,
        })),
      });
    if (benefitTags.length > 0)
      await db.jobVersionBenefitTag.createMany({
        data: benefitTags.map((item) => ({
          jobVersionId: toJobVersionId,
          benefitTagId: item.benefitTagId,
          kind: item.kind,
          ordinal: item.ordinal,
        })),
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
        ...(query.locationId ? [jobLocationWhere(query.locationId)] : []),
      ],
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.workplaceType ? { workplaceType: query.workplaceType } : {}),
      ...(query.skillId && query.skillId.length > 0
        ? {
            skills: {
              some: {
                skill: {
                  // A retired variant ID filters by its canonical skill.
                  OR: [
                    { publicId: { in: query.skillId } },
                    { variants: { some: { publicId: { in: query.skillId } } } },
                  ],
                },
              },
            },
          }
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
    query: RecommendationCorpusQuery & { versionIds?: bigint[] },
  ): Prisma.JobVersionWhereInput {
    return {
      versionStatus: 'PUBLISHED',
      publishedAt: { not: null },
      ...(query.versionIds ? { id: { in: query.versionIds } } : {}),
      job: {
        status: 'PUBLISHED',
        deletedAt: null,
        applications: {
          none: { candidateProfileId: query.candidateProfileId },
        },
        company: {
          status: 'ACTIVE',
          deletedAt: null,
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
        ...(query.locationId ? [jobLocationWhere(query.locationId)] : []),
      ],
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.workplaceType ? { workplaceType: query.workplaceType } : {}),
    };
  }
}
