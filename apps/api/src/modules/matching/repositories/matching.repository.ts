import { Injectable } from '@nestjs/common';
import { isNewerParseRun } from '../../resume-parsing/utils/resume-analysis-state.util';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { HARD_JOB_VERSION_SKILL_WHERE } from '../../skills/skill-kind';
import type { ApplicationMatchingTarget } from '../application-matching.service';
import {
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_PIPELINE_TYPE,
} from '../constants/matching.constants';

type DbClient = PrismaService | Prisma.TransactionClient;

export type ApplicationMatchingSource = Prisma.ApplicationGetPayload<{
  select: {
    id: true;
    publicId: true;
    jobVersionId: true;
    resumeVersionId: true;
    jobVersion: { select: { publicId: true } };
    resumeVersion: { select: { publicId: true } };
  };
}>;

@Injectable()
export class MatchingRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActivePipelineByCodeAndType(
    code: string,
    pipelineType: string,
    db: DbClient = this.prisma,
  ) {
    return db.aiPipelineVersion.findFirst({
      where: { code, pipelineType, isActive: true },
    });
  }

  /**
   * Resolves the parse run an application's profile and score are based on and
   * keeps the pin consistent, atomically. A pin that is SUCCEEDED and has a
   * stored profile is never overwritten (a later reparse of the same CV does
   * not change an already-submitted application). Otherwise - no pin, pin not
   * succeeded, or pin without a stored profile - the pin moves to the latest
   * succeeded run of the submitted resume version, preferring one with a
   * profile. Returns null when the version has no succeeded run.
   */
  resolveSnapshotParseRunId(applicationId: bigint): Promise<bigint | null> {
    return this.prisma.$transaction(async (tx) => {
      const application = await this.lockApplicationPin(applicationId, tx);
      if (!application) return null;
      const pin = application.resumeParseRun;
      if (pin && pin.status === 'SUCCEEDED' && pin.profiles.length > 0)
        return pin.id;

      const where = {
        resumeVersionId: application.resumeVersionId,
        status: 'SUCCEEDED',
      };
      const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
      const candidate =
        (await tx.resumeParseRun.findFirst({
          where: { ...where, profiles: { some: {} } },
          select: { id: true },
          orderBy,
        })) ??
        (await tx.resumeParseRun.findFirst({
          where,
          select: { id: true },
          orderBy,
        }));
      if (!candidate) return null;
      if (candidate.id !== application.resumeParseRunId)
        await tx.application.update({
          where: { id: applicationId },
          // The pair assessment is keyed by the parse run; a moved pin drops it.
          data: {
            resumeParseRunId: candidate.id,
            currentAssessmentRunId: null,
          },
        });
      return candidate.id;
    });
  }

  /**
   * Explicit recruiter action: moves the pin to the latest succeeded run with a
   * stored profile when that run is newer than the pinned one. Returns the new
   * pinned run id, or null when nothing newer is available (pin untouched).
   */
  adoptLatestProfiledParseRun(applicationId: bigint): Promise<bigint | null> {
    return this.prisma.$transaction(async (tx) => {
      const application = await this.lockApplicationPin(applicationId, tx);
      if (!application) return null;
      const latest = await tx.resumeParseRun.findFirst({
        where: {
          resumeVersionId: application.resumeVersionId,
          status: 'SUCCEEDED',
          profiles: { some: {} },
        },
        select: { id: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!latest) return null;
      const pin = application.resumeParseRun;
      if (pin && !isNewerParseRun(latest, pin)) return null;
      await tx.application.update({
        where: { id: applicationId },
        data: { resumeParseRunId: latest.id, currentAssessmentRunId: null },
      });
      return latest.id;
    });
  }

  private async lockApplicationPin(
    applicationId: bigint,
    tx: Prisma.TransactionClient,
  ) {
    await tx.$queryRaw`SELECT id FROM applications WHERE id = ${applicationId} FOR UPDATE`;
    return tx.application.findUnique({
      where: { id: applicationId },
      select: {
        resumeVersionId: true,
        resumeParseRunId: true,
        resumeParseRun: {
          select: {
            id: true,
            status: true,
            createdAt: true,
            profiles: { select: { id: true }, take: 1 },
          },
        },
      },
    });
  }

  findPipelineByCodeAndType(
    code: string,
    pipelineType: string,
    db: DbClient = this.prisma,
  ) {
    return db.aiPipelineVersion.findFirst({ where: { code, pipelineType } });
  }

  /**
   * Initial automatic analysis recovery: active applications whose current
   * result is missing, belongs to another (older/non-hybrid) pipeline code or
   * to another snapshot than the one the application would be analysed on, and
   * that have no run (of any status) for the exact
   * application/job/parse/active-pipeline tuple. A new hybrid pipeline code
   * therefore re-analyzes applications still pointing at the previous hybrid
   * runs in reconciler batches; previous runs are kept as immutable history.
   * A SUCCEEDED run for the tuple means the pointer only needs repair (see
   * `findApplicationsNeedingCurrentRepair`), so the tuple guard keeps those
   * out of this scan without a broader per-pipeline success guard.
   */
  findApplicationsMissingHybridRun(
    limit: number,
  ): Promise<ApplicationMatchingTarget[]> {
    return this.prisma.$queryRaw<ApplicationMatchingTarget[]>(Prisma.sql`
      SELECT a.id,
             a.job_version_id AS "jobVersionId",
             a.resume_version_id AS "resumeVersionId"
      FROM applications AS a
      JOIN recruitment_stages AS stage ON stage.id = a.current_stage_id
      JOIN LATERAL (
        SELECT id FROM ai_pipeline_versions
        WHERE code = ${MATCHING_HYBRID_PIPELINE_CODE}
          AND pipeline_type = ${MATCHING_PIPELINE_TYPE}
          AND is_active
        LIMIT 1
      ) AS pipeline ON true
      JOIN LATERAL (
        SELECT rp.id FROM resume_parse_runs AS rp
        WHERE rp.resume_version_id = a.resume_version_id
          AND rp.status = 'SUCCEEDED'
        ORDER BY (
            rp.id = a.resume_parse_run_id
            AND EXISTS (SELECT 1 FROM resume_parse_profiles AS pp WHERE pp.parse_run_id = rp.id)
          ) DESC,
          EXISTS (SELECT 1 FROM resume_parse_profiles AS pp WHERE pp.parse_run_id = rp.id) DESC,
          rp.created_at DESC, rp.id DESC
        LIMIT 1
      ) AS parse ON true
      LEFT JOIN application_match_runs AS current_run
        ON current_run.id = a.current_match_run_id
      LEFT JOIN ai_pipeline_versions AS current_pipeline
        ON current_pipeline.id = current_run.pipeline_version_id
      WHERE a.withdrawn_at IS NULL
        AND stage.is_terminal = false
        AND (
          a.current_match_run_id IS NULL
          OR current_pipeline.code <> ${MATCHING_HYBRID_PIPELINE_CODE}
          OR current_run.job_version_id <> a.job_version_id
          OR current_run.resume_parse_run_id <> parse.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM application_match_runs AS tuple_run
          WHERE tuple_run.application_id = a.id
            AND tuple_run.job_version_id = a.job_version_id
            AND tuple_run.resume_parse_run_id = parse.id
            AND tuple_run.pipeline_version_id = pipeline.id
        )
      ORDER BY a.id
      LIMIT ${limit}
    `);
  }

  /**
   * Applications whose current match pointer is missing or points to another
   * snapshot (job version or parse run) although an already SUCCEEDED run of
   * the active hybrid pipeline exists for exactly the pinned snapshot. These
   * only need the pointer repaired, never a new run or a reparse. Withdrawn
   * and terminal applications are excluded.
   */
  async findApplicationsNeedingCurrentRepair(limit: number): Promise<bigint[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
      SELECT a.id
      FROM applications AS a
      JOIN recruitment_stages AS stage ON stage.id = a.current_stage_id
      LEFT JOIN application_match_runs AS current_run
        ON current_run.id = a.current_match_run_id
      LEFT JOIN ai_pipeline_versions AS current_pipeline
        ON current_pipeline.id = current_run.pipeline_version_id
      WHERE a.withdrawn_at IS NULL
        AND stage.is_terminal = false
        AND a.resume_parse_run_id IS NOT NULL
        AND (
          current_run.id IS NULL
          OR current_pipeline.code <> ${MATCHING_HYBRID_PIPELINE_CODE}
          OR current_run.job_version_id <> a.job_version_id
          OR current_run.resume_parse_run_id <> a.resume_parse_run_id
        )
        AND EXISTS (
          SELECT 1
          FROM application_match_runs AS candidate
          JOIN ai_pipeline_versions AS candidate_pipeline
            ON candidate_pipeline.id = candidate.pipeline_version_id
          WHERE candidate.application_id = a.id
            AND candidate.status = 'SUCCEEDED'
            AND candidate.job_version_id = a.job_version_id
            AND candidate.resume_parse_run_id = a.resume_parse_run_id
            AND candidate_pipeline.is_active
            AND candidate_pipeline.code = ${MATCHING_HYBRID_PIPELINE_CODE}
            AND candidate_pipeline.pipeline_type = ${MATCHING_PIPELINE_TYPE}
        )
      ORDER BY a.id
      LIMIT ${limit}
    `);
    return rows.map((row) => row.id);
  }

  /**
   * Active applications whose pin is missing, not succeeded or without a stored
   * profile while the submitted resume version has a succeeded run that could
   * replace it (latest with a profile preferred). Applications with a good pin
   * are never returned: their snapshot only changes through an explicit
   * adopt-latest action. `resumeVersionId` narrows the scan to one CV.
   */
  findApplicationsNeedingSnapshotRepin(
    limit: number,
    resumeVersionId?: bigint,
  ): Promise<ApplicationMatchingTarget[]> {
    return this.prisma.$queryRaw<ApplicationMatchingTarget[]>(Prisma.sql`
      SELECT a.id,
             a.job_version_id AS "jobVersionId",
             a.resume_version_id AS "resumeVersionId"
      FROM applications AS a
      JOIN recruitment_stages AS stage ON stage.id = a.current_stage_id
      JOIN LATERAL (
        SELECT rp.id FROM resume_parse_runs AS rp
        WHERE rp.resume_version_id = a.resume_version_id
          AND rp.status = 'SUCCEEDED'
        ORDER BY EXISTS (
            SELECT 1 FROM resume_parse_profiles AS pp WHERE pp.parse_run_id = rp.id
          ) DESC,
          rp.created_at DESC, rp.id DESC
        LIMIT 1
      ) AS candidate ON true
      LEFT JOIN resume_parse_runs AS pin ON pin.id = a.resume_parse_run_id
      WHERE a.withdrawn_at IS NULL
        AND stage.is_terminal = false
        ${resumeVersionId === undefined ? Prisma.empty : Prisma.sql`AND a.resume_version_id = ${resumeVersionId}`}
        AND candidate.id IS DISTINCT FROM a.resume_parse_run_id
        AND (
          pin.id IS NULL
          OR pin.status <> 'SUCCEEDED'
          OR NOT EXISTS (
            SELECT 1 FROM resume_parse_profiles AS pp WHERE pp.parse_run_id = pin.id
          )
        )
      ORDER BY a.id
      LIMIT ${limit}
    `);
  }

  findApplicationSource(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ): Promise<ApplicationMatchingSource | null> {
    return db.application.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        publicId: true,
        jobVersionId: true,
        resumeVersionId: true,
        jobVersion: { select: { publicId: true } },
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  findJobVersionRequirements(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findUnique({
      where: { id: jobVersionId },
      select: {
        id: true,
        publicId: true,
        jobId: true,
        job: { select: { publicId: true } },
        versionNo: true,
        versionStatus: true,
        experienceMinMonths: true,
        experienceMaxMonths: true,
        educationMinDegree: true,
        skills: {
          where: HARD_JOB_VERSION_SKILL_WHERE,
          select: {
            id: true,
            jobVersionId: true,
            skillId: true,
            importance: true,
            isRequired: true,
            weight: true,
            minExperienceMonths: true,
            skill: {
              select: {
                id: true,
                publicId: true,
                name: true,
                normalizedName: true,
              },
            },
          },
          orderBy: [
            { isRequired: 'desc' },
            { importance: 'desc' },
            { skillId: 'asc' },
          ],
        },
      },
    });
  }
}
