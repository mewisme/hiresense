import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { ApplicationSource } from '../types/application-source.type';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateApplicationInput {
  jobId: string;
  jobVersionId: string;
  candidateProfileId: string;
  resumeVersionId: string;
  currentStageId: string;
  source?: ApplicationSource;
  coverLetter?: string | null;
}

export interface RecruiterApplicationsQuery {
  stageId?: string;
  jobVersionId?: string;
  sortBy: 'APPLIED_AT' | 'MATCH_SCORE';
  sortDirection: 'asc' | 'desc';
  rankingPipelineCode: string;
  skip: number;
  take: number;
}

const recruiterApplicationListInclude = {
  candidateProfile: true,
  resumeVersion: {
    include: {
      resume: true,
      parseRuns: {
        where: { status: 'SUCCEEDED' },
        orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
        take: 1,
        select: { id: true },
      },
    },
  },
  currentStage: true,
  jobVersion: true,
  currentMatchRun: {
    select: {
      id: true,
      status: true,
      overallScore: true,
      resumeParseRunId: true,
      jobVersionId: true,
      completedAt: true,
      pipelineVersion: { select: { code: true, semanticVersion: true } },
      components: { select: { componentCode: true, details: true } },
    },
  },
} satisfies Prisma.ApplicationInclude;

export type RecruiterApplicationListRecord = Prisma.ApplicationGetPayload<{
  include: typeof recruiterApplicationListInclude;
}>;

@Injectable()
export class ApplicationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, db: DbClient = this.prisma) {
    return db.application.findUnique({ where: { id } });
  }

  findByJobAndCandidate(
    jobId: string,
    candidateProfileId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findUnique({
      where: { jobId_candidateProfileId: { jobId, candidateProfileId } },
    });
  }

  findCandidateOwnedById(
    id: string,
    candidateProfileId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { id, candidateProfileId },
    });
  }

  findByCandidateProfileId(
    candidateProfileId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findMany({
      where: { candidateProfileId },
      include: {
        job: { include: { company: true } },
        jobVersion: true,
        currentStage: true,
      },
      orderBy: { appliedAt: 'desc' },
    });
  }

  findCandidateOwnedByIdWithDetail(
    id: string,
    candidateProfileId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { id, candidateProfileId },
      include: {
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

  findByJobId(jobId: string, db: DbClient = this.prisma) {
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

  findCandidateOwnedByIdWithStage(
    id: string,
    candidateProfileId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { id, candidateProfileId },
      include: { currentStage: true },
    });
  }

  async findRecruiterApplications(
    jobId: string,
    companyId: string,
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
    jobId: string,
    companyId: string,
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
    jobId: string,
    companyId: string,
    query: RecruiterApplicationsQuery,
    db: DbClient,
  ) {
    if (!query.jobVersionId)
      throw new Error('jobVersionId is required for match score ranking');
    const stageFilter = query.stageId
      ? Prisma.sql`AND a.current_stage_id = CAST(${query.stageId} AS uuid)`
      : Prisma.sql``;
    const scoreDirection =
      query.sortDirection === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const rows = await db.$queryRaw<Array<{ id: string }>>(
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
          WHERE a.job_id = CAST(${jobId} AS uuid)
            AND j.company_id = CAST(${companyId} AS uuid)
            AND a.job_version_id = CAST(${query.jobVersionId} AS uuid)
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
  }

  findRecruiterOwnedByIdWithDetail(
    id: string,
    companyId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        id,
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

  findRecruiterOwnedByIdWithStage(
    id: string,
    companyId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        id,
        job: { companyId },
      },
      include: {
        currentStage: true,
      },
    });
  }

  findRecruiterResumeTarget(
    id: string,
    companyId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: {
        id,
        job: { companyId },
      },
      select: {
        id: true,
        resumeVersionId: true,
        resumeVersion: {
          select: {
            id: true,
            versionNo: true,
            fileObjectId: true,
            resume: {
              select: {
                id: true,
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
    });
  }

  updateCurrentStage(
    id: string,
    currentStageId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.update({
      where: { id },
      data: { currentStageId },
    });
  }

  withdraw(
    id: string,
    currentStageId: string,
    withdrawnAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.application.update({
      where: { id },
      data: { currentStageId, withdrawnAt },
    });
  }

  async lockById(id: string, db: Prisma.TransactionClient): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM applications WHERE id = CAST(${id} AS uuid) FOR UPDATE`,
    );

    return rows.length > 0;
  }

  async lockCandidateOwnedById(
    id: string,
    candidateProfileId: string,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT id
        FROM applications
        WHERE id = CAST(${id} AS uuid)
          AND candidate_profile_id = CAST(${candidateProfileId} AS uuid)
        FOR UPDATE
      `,
    );
    return rows.length > 0;
  }

  async lockRecruiterOwnedById(
    id: string,
    companyId: string,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT a.id
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE a.id = CAST(${id} AS uuid)
          AND j.company_id = CAST(${companyId} AS uuid)
        FOR UPDATE OF a
      `,
    );
    return rows.length > 0;
  }
}
