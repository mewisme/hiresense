import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { MetricsService } from '../../../infrastructure/metrics/metrics.service';
import { HARD_JOB_VERSION_SKILL_WHERE } from '../../skills/skill-kind';
import type { ApplicationSource } from '../types/application-source.type';
import type { CompanyActor } from '../../companies/company-access.service';
import { buildCompanyReadWhere } from '../../companies/company-access.policy';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from '../policies/application-access.policy';
import type { ApplicationSummary } from '@hiresense/types';
import type {
  LatestResumeParseRunSummary,
  ParseRunRef,
} from '../../resume-parsing/utils/resume-analysis-state.util';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateApplicationInput {
  jobId: bigint;
  jobVersionId: bigint;
  candidateProfileId: bigint;
  resumeVersionId: bigint;
  resumeParseRunId?: bigint | null;
  currentStageId: bigint;
  source?: ApplicationSource;
  coverLetter?: string | null;
}

export interface RecruiterApplicationsQuery {
  actor: CompanyActor;
  companyIds?: string[];
  jobIds?: string[];
  stageCodes?: string[];
  candidateProfileId?: bigint;
  q?: string;
  appliedFrom?: string;
  appliedBefore?: string;
  viewStatus?: 'ALL' | 'SEEN' | 'UNSEEN';
  jobVersionId?: bigint;
  sortBy: 'APPLIED_AT' | 'MATCH_SCORE';
  sortDirection: 'asc' | 'desc';
  rankingPipelineCode: string;
  minScore?: number;
  now: Date;
  skip: number;
  take: number;
}

const recruiterApplicationListInclude = {
  job: { include: { company: true } },
  candidateProfile: true,
  resumeVersion: { include: { resume: true } },
  // The snapshot the profile and the score are pinned to.
  resumeParseRun: { select: { id: true, createdAt: true } },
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
      pipelineVersion: {
        select: { code: true, semanticVersion: true, isActive: true },
      },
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

type ListTiming = {
  stageEnteredAt: Date;
  viewedAt: Date | null;
  nextInterview: {
    publicId: string;
    startsAt: Date;
    endsAt: Date;
    timezone: string;
    candidateConfirmedAt: Date | null;
  } | null;
  latestParseRun: LatestResumeParseRunSummary | null;
  /** Newest succeeded run with a stored profile of the submitted CV. */
  latestProfiledParseRun: ParseRunRef | null;
};
export type RecruiterApplicationListRecord = Prisma.ApplicationGetPayload<{
  include: typeof recruiterApplicationListInclude;
}> &
  ListTiming;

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
              where: HARD_JOB_VERSION_SKILL_WHERE,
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
      include: {
        currentStage: true,
        job: { select: { id: true, companyId: true, publicId: true } },
      },
    });
  }

  async findRecruiterApplications(
    query: RecruiterApplicationsQuery,
    db: DbClient = this.prisma,
  ): Promise<RecruiterApplicationListRecord[]> {
    const direction =
      query.sortDirection === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const order =
      query.sortBy === 'MATCH_SCORE'
        ? Prisma.sql`ranking_score DESC NULLS LAST, applied_at ASC, id ASC`
        : Prisma.sql`applied_at ${direction}, id ${direction}`;
    const scoreOrder =
      query.sortBy === 'MATCH_SCORE'
        ? Prisma.sql`ranking_score ${direction} NULLS LAST, applied_at ASC, id ASC`
        : order;
    const startedAt = performance.now();
    try {
      const rows = await db.$queryRaw<
        Array<{ id: bigint; stageEnteredAt: Date; viewedAt: Date | null }>
      >(Prisma.sql`
        ${this.buildApplicationsCte(query)}
        SELECT id, stage_entered_at AS "stageEnteredAt", viewed_at AS "viewedAt" FROM ranked
        WHERE ${this.buildListFilter(query)}
        ORDER BY ${scoreOrder} LIMIT ${query.take} OFFSET ${query.skip}
      `);
      if (!rows.length) return [];
      const items = await db.application.findMany({
        where: {
          id: { in: rows.map((row) => row.id) },
          ...this.buildHydrationWhere(query),
        },
        include: {
          ...recruiterApplicationListInclude,
          interviews: {
            where: { status: 'SCHEDULED', endsAt: { gt: query.now } },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
            take: 1,
            select: {
              publicId: true,
              startsAt: true,
              endsAt: true,
              timezone: true,
              candidateConfirmedAt: true,
            },
          },
        },
      });
      const byId = new Map(items.map((item) => [item.id, item]));
      const latestRuns = await db.resumeParseRun.findMany({
        where: {
          resumeVersionId: {
            in: [...new Set(items.map((item) => item.resumeVersionId))],
          },
        },
        distinct: ['resumeVersionId'],
        orderBy: [
          { resumeVersionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: {
          id: true,
          resumeVersionId: true,
          status: true,
          createdAt: true,
          startedAt: true,
          progressStage: true,
          progressPercent: true,
          progressParts: true,
          progressCounts: true,
          profiles: { select: { id: true }, take: 1 },
        },
      });
      const latestByVersion = new Map(
        latestRuns.map((run) => [run.resumeVersionId, run]),
      );
      const latestProfiled = await db.resumeParseRun.findMany({
        where: {
          resumeVersionId: {
            in: [...new Set(items.map((item) => item.resumeVersionId))],
          },
          status: 'SUCCEEDED',
          profiles: { some: {} },
        },
        distinct: ['resumeVersionId'],
        orderBy: [
          { resumeVersionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { id: true, resumeVersionId: true, createdAt: true },
      });
      const profiledByVersion = new Map(
        latestProfiled.map((run) => [run.resumeVersionId, run]),
      );
      return rows.flatMap((row) => {
        const item = byId.get(row.id);
        return item
          ? [
              {
                ...item,
                stageEnteredAt: row.stageEnteredAt,
                viewedAt: row.viewedAt,
                // A closed application has no upcoming interview, even when
                // legacy data still holds an uncancelled one.
                nextInterview:
                  item.withdrawnAt !== null || item.currentStage.isTerminal
                    ? null
                    : (item.interviews[0] ?? null),
                latestParseRun:
                  latestByVersion.get(item.resumeVersionId) ?? null,
                latestProfiledParseRun:
                  profiledByVersion.get(item.resumeVersionId) ?? null,
              },
            ]
          : [];
      });
    } finally {
      this.metrics.observeDatabaseQuery(
        'recruiter_application_ranking',
        (performance.now() - startedAt) / 1000,
      );
    }
  }

  async countRecruiterApplications(
    query: RecruiterApplicationsQuery,
    db: DbClient = this.prisma,
  ) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      ${this.buildApplicationsCte(query)}
      SELECT COUNT(*) AS count FROM ranked WHERE ${this.buildListFilter(query)}
    `);
    return Number(rows[0]?.count ?? 0n);
  }

  async summarizeApplications(
    query: RecruiterApplicationsQuery,
    db: DbClient = this.prisma,
  ): Promise<ApplicationSummary> {
    const staleCutoff = new Date(query.now.getTime() - 7 * 86_400_000);
    const rows = await db.$queryRaw<
      Array<{
        all: bigint;
        unseen: bigint;
        applied: bigint;
        inProgress: bigint;
        stale: bigint;
      }>
    >(Prisma.sql`
      ${this.buildApplicationsCte(query)}
      SELECT COUNT(*) AS all,
        COUNT(*) FILTER (WHERE viewed_at IS NULL) AS unseen,
        COUNT(*) FILTER (WHERE stage_code = 'APPLIED') AS applied,
        COUNT(*) FILTER (WHERE stage_code IN ('SCREENING','SHORTLISTED','INTERVIEW','OFFER')) AS "inProgress",
        COUNT(*) FILTER (WHERE NOT is_terminal AND stage_entered_at <= ${staleCutoff}) AS stale
      FROM ranked WHERE ${this.buildScoreFilter(query)}
    `);
    const row = rows[0];
    return {
      all: Number(row?.all ?? 0),
      unseen: query.candidateProfileId ? null : Number(row?.unseen ?? 0),
      applied: Number(row?.applied ?? 0),
      inProgress: Number(row?.inProgress ?? 0),
      stale: Number(row?.stale ?? 0),
    };
  }

  private buildScoreFilter(query: RecruiterApplicationsQuery) {
    return query.minScore != null
      ? Prisma.sql`ranking_score >= ${query.minScore}`
      : Prisma.sql`TRUE`;
  }

  private buildListFilter(query: RecruiterApplicationsQuery) {
    return Prisma.sql`${this.buildScoreFilter(query)}
      ${query.stageCodes?.length ? Prisma.sql`AND stage_code IN (${Prisma.join(query.stageCodes)})` : Prisma.empty}
      ${query.viewStatus === 'UNSEEN' ? Prisma.sql`AND viewed_at IS NULL` : query.viewStatus === 'SEEN' ? Prisma.sql`AND viewed_at IS NOT NULL` : Prisma.empty}`;
  }

  private buildHydrationWhere(
    query: RecruiterApplicationsQuery,
  ): Prisma.ApplicationWhereInput {
    return {
      ...(query.candidateProfileId
        ? {
            candidateProfileId: query.candidateProfileId,
            candidateProfile: { userId: query.actor.id },
          }
        : {}),
      job: {
        ...(query.jobIds?.length ? { publicId: { in: query.jobIds } } : {}),
        company: {
          ...(query.candidateProfileId
            ? {}
            : buildCompanyReadWhere(
                query.actor,
                APPLICATION_VIEW_MEMBERSHIP_ROLES,
              )),
          ...(query.companyIds?.length
            ? { publicId: { in: query.companyIds } }
            : {}),
        },
      },
    };
  }

  private buildApplicationsCte(query: RecruiterApplicationsQuery): Prisma.Sql {
    // Derive the global-admin branch from the same policy used by hydration.
    const companyPolicy = buildCompanyReadWhere(
      query.actor,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    const access = query.candidateProfileId
      ? Prisma.sql`a.candidate_profile_id = ${query.candidateProfileId} AND cp.user_id = ${query.actor.id}`
      : Prisma.sql`c.deleted_at IS NULL ${
          companyPolicy.status
            ? Prisma.sql`AND c.status = 'ACTIVE' AND EXISTS (
          SELECT 1 FROM company_memberships cm WHERE cm.company_id = c.id
            AND cm.user_id = ${query.actor.id} AND cm.status = 'ACTIVE'
            AND cm.role IN (${Prisma.join([...APPLICATION_VIEW_MEMBERSHIP_ROLES])})
        )`
            : Prisma.empty
        }`;
    const term = query.q ? `%${query.q.replace(/[\\%_]/g, '\\$&')}%` : null;
    return Prisma.sql`
      WITH ranked AS (
        SELECT a.id, a.applied_at, s.code AS stage_code, s.is_terminal,
          COALESCE(stage_history.created_at, a.applied_at) AS stage_entered_at,
          av.last_viewed_at AS viewed_at,
          CASE WHEN mr.status = 'SUCCEEDED' AND mr.overall_score IS NOT NULL
            AND pv.code = ${query.rankingPipelineCode} AND pv.is_active = true
            AND mr.job_version_id = a.job_version_id AND mr.resume_parse_run_id = a.resume_parse_run_id
            THEN mr.overall_score ELSE NULL END AS ranking_score
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        JOIN companies c ON c.id = j.company_id
        JOIN candidate_profiles cp ON cp.id = a.candidate_profile_id
        JOIN job_versions jv ON jv.id = a.job_version_id
        JOIN recruitment_stages s ON s.id = a.current_stage_id
        LEFT JOIN application_views av ON av.application_id = a.id AND av.user_id = ${query.actor.id}
        LEFT JOIN application_match_runs mr ON mr.id = a.current_match_run_id
        LEFT JOIN ai_pipeline_versions pv ON pv.id = mr.pipeline_version_id
        LEFT JOIN LATERAL (
          SELECT h.created_at FROM application_stage_history h
          WHERE h.application_id = a.id AND h.to_stage_id = a.current_stage_id
          ORDER BY h.created_at DESC, h.id DESC LIMIT 1
        ) stage_history ON TRUE
        WHERE ${access}
          ${query.companyIds?.length ? Prisma.sql`AND c.public_id IN (${Prisma.join(query.companyIds)})` : Prisma.empty}
          ${query.jobIds?.length ? Prisma.sql`AND j.public_id IN (${Prisma.join(query.jobIds)})` : Prisma.empty}
          ${query.jobVersionId ? Prisma.sql`AND a.job_version_id = ${query.jobVersionId}` : Prisma.empty}
          ${query.appliedFrom ? Prisma.sql`AND a.applied_at >= ${new Date(query.appliedFrom)}` : Prisma.empty}
          ${query.appliedBefore ? Prisma.sql`AND a.applied_at < ${new Date(query.appliedBefore)}` : Prisma.empty}
          ${term ? (query.candidateProfileId ? Prisma.sql`AND jv.title ILIKE ${term}` : Prisma.sql`AND (cp.full_name ILIKE ${term} OR jv.title ILIKE ${term})`) : Prisma.empty}
      )
    `;
  }

  markViewed(
    applicationId: bigint,
    userId: bigint,
    now: Date,
    db: DbClient = this.prisma,
  ) {
    return db.applicationView.upsert({
      where: { applicationId_userId: { applicationId, userId } },
      create: { applicationId, userId, firstViewedAt: now, lastViewedAt: now },
      update: { lastViewedAt: now },
      select: { firstViewedAt: true, lastViewedAt: true },
    });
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
              where: HARD_JOB_VERSION_SKILL_WHERE,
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
        jobVersionId: true,
        resumeVersionId: true,
        resumeParseRunId: true,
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

  findRecruiterProfileTarget(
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
        appliedAt: true,
        resumeParseRunId: true,
        resumeVersionId: true,
        resumeVersion: { select: { publicId: true } },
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
        resumeParseRunId: input.resumeParseRunId ?? null,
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

  /**
   * Points a new application at the newest valid CV/JD assessment of its exact
   * (candidate, job version, parse run): SUCCEEDED first, then in-flight.
   * Never waits for, or starts, an assessment.
   */
  async attachLatestAssessmentRun(
    application: {
      id: bigint;
      candidateProfileId: bigint;
      jobVersionId: bigint;
      resumeParseRunId: bigint | null;
    },
    db: DbClient = this.prisma,
  ): Promise<void> {
    if (application.resumeParseRunId == null) return;
    await db.$executeRaw`
      UPDATE applications
      SET current_assessment_run_id = (
        SELECT r.id FROM cv_job_assessment_runs r
        WHERE r.candidate_profile_id = ${application.candidateProfileId}
          AND r.job_version_id = ${application.jobVersionId}
          AND r.resume_parse_run_id = ${application.resumeParseRunId}
          AND r.status IN ('SUCCEEDED', 'PENDING', 'PROCESSING')
        ORDER BY (r.status = 'SUCCEEDED') DESC, r.created_at DESC, r.id DESC
        LIMIT 1)
      WHERE id = ${application.id}`;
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
        job: { select: { publicId: true, companyId: true } },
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
        job: { select: { publicId: true, companyId: true } },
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
