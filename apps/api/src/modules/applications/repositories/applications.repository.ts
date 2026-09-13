import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { MetricsService } from '../../../infrastructure/metrics/metrics.service';
import type { ApplicationSource } from '../types/application-source.type';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateApplicationInput {
  jobId: bigint;
  jobVersionId: bigint;
  candidateProfileId: bigint;
  resumeVersionId: bigint;
  currentStageId: bigint;
  source?: ApplicationSource;
  coverLetter?: string | null;
}

export interface RecruiterApplicationsQuery {
  stageId?: bigint;
  jobVersionId?: bigint;
  sortBy: 'APPLIED_AT' | 'MATCH_SCORE';
  sortDirection: 'asc' | 'desc';
  rankingPipelineCode: string;
  skip: number;
  take: number;
}

const recruiterApplicationListInclude = {
  job: { select: { publicId: true } },
  candidateProfile: true,
  resumeVersion: {
    include: {
      resume: true,
      parseRuns: {
        where: { status: 'SUCCEEDED' },
        orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
        take: 1,
        select: { id: true, publicId: true },
      },
    },
  },
  currentStage: true,
  jobVersion: true,
  currentMatchRun: {
    select: {
      id: true,
      publicId: true,
      status: true,
      overallScore: true,
      resumeParseRunId: true,
      jobVersionId: true,
      completedAt: true,
      pipelineVersion: { select: { code: true, semanticVersion: true } },
      components: { select: { componentCode: true, details: true } },
      skillResults: {
        select: {
          status: true,
          jobVersionSkill: { select: { isRequired: true } },
        },
      },
    },
  },
} satisfies Prisma.ApplicationInclude;

export type RecruiterApplicationListRecord = Prisma.ApplicationGetPayload<{
  include: typeof recruiterApplicationListInclude;
}>;

@Injectable()
export class ApplicationsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.application.findUnique({ where: { id } });
  }

  findByJobAndCandidate(
    jobId: bigint,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findUnique({
      where: { jobId_candidateProfileId: { jobId, candidateProfileId } },
    });
  }

  findCandidateOwnedByPublicId(
    publicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId, candidateProfileId },
    });
  }

  findByCandidateProfileId(
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findMany({
      where: { candidateProfileId },
      include: {
        job: { include: { company: true } },
        jobVersion: true,
        resumeVersion: { select: { publicId: true } },
        currentStage: true,
      },
      orderBy: { appliedAt: 'desc' },
    });
  }

  findCandidateOwnedByPublicIdWithDetail(
    publicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId, candidateProfileId },
      include: {
        candidateProfile: true,
        job: { include: { company: true } },
        jobVersion: {
          include: {
            skills: {
              include: { skill: true },
              orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
            },
          },
        },
        resumeVersion: { include: { resume: true } },
        currentStage: true,
      },
    });
  }

  findByJobId(jobId: bigint, db: DbClient = this.prisma) {
    return db.application.findMany({
      where: { jobId },
      include: {
        candidateProfile: true,
        resumeVersion: {
          include: { resume: true },
        },
        currentStage: true,
      },
      orderBy: { appliedAt: 'desc' },
    });
  }

  findCandidateOwnedByPublicIdWithStage(
    publicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId, candidateProfileId },
      include: { currentStage: true },
    });
  }

  async findRecruiterApplications(
    jobId: bigint,
    companyId: bigint,
    query: RecruiterApplicationsQuery,
    db: DbClient = this.prisma,
  ) {
    const where: Prisma.ApplicationWhereInput = {
      jobId,
      job: { companyId },
      ...(query.stageId ? { currentStageId: query.stageId } : {}),
      ...(query.jobVersionId ? { jobVersionId: query.jobVersionId } : {}),
    };
    if (query.sortBy === 'MATCH_SCORE') {
      if (!query.jobVersionId)
        throw new Error('jobVersionId is required for match score ranking');
      const ids = await this.findRankedRecruiterApplicationIds(
        jobId,
        companyId,
        query,
        db,
      );
      if (ids.length === 0) return [];
      const items = await db.application.findMany({
        where: { ...where, id: { in: ids } },
        include: recruiterApplicationListInclude,
      });
      const byId = new Map(items.map((item) => [item.id, item] as const));
      return ids.flatMap((id) => {
        const item = byId.get(id);
        return item ? [item] : [];
      });
    }
    return db.application.findMany({
      where: {
        ...where,
      },
      include: recruiterApplicationListInclude,
      orderBy: [
        { appliedAt: query.sortDirection },
        { id: query.sortDirection },
      ],
      skip: query.skip,
      take: query.take,
    });
  }

  countRecruiterApplications(
    jobId: bigint,
    companyId: bigint,
    query: RecruiterApplicationsQuery,
    db: DbClient = this.prisma,
  ) {
    return db.application.count({
      where: {
        jobId,
        job: { companyId },
        ...(query.stageId ? { currentStageId: query.stageId } : {}),
        ...(query.jobVersionId ? { jobVersionId: query.jobVersionId } : {}),
      },
    });
  }

  private async findRankedRecruiterApplicationIds(
    jobId: bigint,
    companyId: bigint,
    query: RecruiterApplicationsQuery,
    db: DbClient,
  ) {
    if (!query.jobVersionId)
      throw new Error('jobVersionId is required for match score ranking');
    const stageFilter = query.stageId
      ? Prisma.sql`AND a.current_stage_id = ${query.stageId}`
      : Prisma.sql``;
    const scoreDirection =
      query.sortDirection === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const startedAt = performance.now();
    try {
      const rows = await db.$queryRaw<Array<{ id: bigint }>>(
        Prisma.sql`
        WITH ranked AS (
          SELECT
            a.id,
            a.applied_at,
            CASE
              WHEN mr.status = 'SUCCEEDED'
                AND mr.overall_score IS NOT NULL
                AND pv.code = ${query.rankingPipelineCode}
                AND mr.job_version_id = a.job_version_id
                AND mr.resume_parse_run_id = latest_parse.id
              THEN mr.overall_score
              ELSE NULL
            END AS ranking_score
          FROM applications a
          JOIN jobs j ON j.id = a.job_id
          LEFT JOIN application_match_runs mr ON mr.id = a.current_match_run_id
          LEFT JOIN ai_pipeline_versions pv ON pv.id = mr.pipeline_version_id
          LEFT JOIN LATERAL (
            SELECT rpr.id
            FROM resume_parse_runs rpr
            WHERE rpr.resume_version_id = a.resume_version_id
              AND rpr.status = 'SUCCEEDED'
            ORDER BY rpr.created_at DESC, rpr.id DESC
            LIMIT 1
          ) latest_parse ON TRUE
          WHERE a.job_id = ${jobId}
            AND j.company_id = ${companyId}
            AND a.job_version_id = ${query.jobVersionId}
            ${stageFilter}
        )
        SELECT id
        FROM ranked
        ORDER BY
          (ranking_score IS NOT NULL) DESC,
          ranking_score ${scoreDirection} NULLS LAST,
          applied_at ASC,
          id ASC
        LIMIT ${query.take}
        OFFSET ${query.skip}
      `,
      );
      return rows.map((row) => row.id);
    } finally {
      this.metrics.observeDatabaseQuery(
        'recruiter_application_ranking',
        (performance.now() - startedAt) / 1000,
      );
    }
  }

  findRecruiterOwnedByPublicIdWithDetail(
    publicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        publicId,
        job: { companyId },
      },
      include: {
        candidateProfile: true,
        job: { include: { company: true } },
        jobVersion: {
          include: {
            skills: {
              include: { skill: true },
              orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
            },
          },
        },
        resumeVersion: { include: { resume: true } },
        currentStage: true,
      },
    });
  }

  findRecruiterOwnedByPublicIdWithStage(
    publicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        publicId,
        job: { companyId },
      },
      include: {
        currentStage: true,
      },
    });
  }

  findRecruiterResumeTarget(
    publicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        publicId,
        job: { companyId },
      },
      select: {
        id: true,
        publicId: true,
        resumeVersionId: true,
        resumeVersion: {
          select: {
            id: true,
            publicId: true,
            versionNo: true,
            fileObjectId: true,
            resume: {
              select: {
                id: true,
                publicId: true,
                name: true,
              },
            },
          },
        },
      },
    });
  }

  create(input: CreateApplicationInput, db: DbClient = this.prisma) {
    return db.application.create({
      data: {
        jobId: input.jobId,
        jobVersionId: input.jobVersionId,
        candidateProfileId: input.candidateProfileId,
        resumeVersionId: input.resumeVersionId,
        currentStageId: input.currentStageId,
        source: input.source ?? 'DIRECT',
        coverLetter: input.coverLetter ?? null,
      },
      include: {
        job: { select: { publicId: true } },
        jobVersion: { select: { publicId: true } },
        candidateProfile: { select: { publicId: true } },
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  updateCurrentStage(
    id: bigint,
    currentStageId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.update({
      where: { id },
      data: { currentStageId },
      include: {
        job: { select: { publicId: true } },
        jobVersion: { select: { publicId: true } },
        candidateProfile: { select: { publicId: true } },
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  withdraw(
    id: bigint,
    currentStageId: bigint,
    withdrawnAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.application.update({
      where: { id },
      data: { currentStageId, withdrawnAt },
      include: {
        job: { select: { publicId: true } },
        jobVersion: { select: { publicId: true } },
        candidateProfile: { select: { publicId: true } },
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  async lockById(id: bigint, db: Prisma.TransactionClient): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM applications WHERE id = ${id} FOR UPDATE`,
    );

    return rows.length > 0;
  }

  async lockCandidateOwnedByPublicId(
    publicId: string,
    candidateProfileId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`
        SELECT id
        FROM applications
        WHERE public_id = ${publicId}
          AND candidate_profile_id = ${candidateProfileId}
        FOR UPDATE
      `,
    );
    return rows.length > 0;
  }

  async lockRecruiterOwnedByPublicId(
    publicId: string,
    companyId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`
        SELECT a.id
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE a.public_id = ${publicId}
          AND j.company_id = ${companyId}
        FOR UPDATE OF a
      `,
    );
    return rows.length > 0;
  }
}
