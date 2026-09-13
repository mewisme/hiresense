import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { MetricsService } from '../../infrastructure/metrics/metrics.service';
import type { RecruiterAnalyticsWindow } from './analytics-window.util';

type SummaryRow = {
  activeJobs: number;
  expiringSoonJobs: number;
  applicationsReceived: number;
  hiresCompleted: number;
  medianTimeToHireHours: number | null;
};

type StageRow = {
  id: string;
  code: string;
  name: string;
  ordinal: number;
  isTerminal: boolean;
  terminalOutcome: string | null;
  currentCount: number;
  reachedCount: number;
  conversionRate: number;
  medianTimeToStageHours: number | null;
};

type ScoreDistributionRow = {
  analyzedCount: number;
  unscoredCount: number;
  lowCount: number;
  mediumCount: number;
  highCount: number;
  veryHighCount: number;
};

type MissingRequirementRow = {
  skillId: string;
  name: string;
  applicationCount: number;
};
type FailureRow = {
  operation: 'JOB_INTELLIGENCE' | 'MATCHING';
  failedCount: number;
  latestFailureAt: Date | null;
};

@Injectable()
export class RecruiterAnalyticsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  async getCompanyAnalytics(
    companyId: bigint,
    window: RecruiterAnalyticsWindow,
    now: Date,
    rankingPipelineCode: string,
  ) {
    const startedAt = performance.now();
    try {
      const [summaryRows, stages, scoreRows, missingRequirements, failures] =
        await Promise.all([
          this.summary(companyId, window, now),
          this.stages(companyId, window),
          this.scoreDistribution(companyId, window, rankingPipelineCode),
          this.missingRequirements(companyId, window, rankingPipelineCode),
          this.processingFailures(companyId, window),
        ]);
      return {
        summary: summaryRows[0] ?? {
          activeJobs: 0,
          expiringSoonJobs: 0,
          applicationsReceived: 0,
          hiresCompleted: 0,
          medianTimeToHireHours: null,
        },
        stages,
        scoreDistribution: scoreRows[0] ?? {
          analyzedCount: 0,
          unscoredCount: 0,
          lowCount: 0,
          mediumCount: 0,
          highCount: 0,
          veryHighCount: 0,
        },
        missingRequirements,
        processingFailures: failures,
      };
    } finally {
      this.metrics.observeDatabaseQuery(
        'recruiter_company_analytics',
        (performance.now() - startedAt) / 1000,
      );
    }
  }

  private summary(
    companyId: bigint,
    window: RecruiterAnalyticsWindow,
    now: Date,
  ) {
    return this.prisma.$queryRaw<SummaryRow[]>(Prisma.sql`
      SELECT
        (
          SELECT COUNT(*)::int
          FROM jobs j
          JOIN job_versions v ON v.id = j.current_published_version_id AND v.job_id = j.id
          WHERE j.company_id = ${companyId}
            AND j.status = 'PUBLISHED'
            AND j.deleted_at IS NULL
            AND v.version_status = 'PUBLISHED'
            AND v.published_at IS NOT NULL
            AND (v.application_deadline IS NULL OR v.application_deadline > ${now})
        ) AS "activeJobs",
        (
          SELECT COUNT(*)::int
          FROM jobs j
          JOIN job_versions v ON v.id = j.current_published_version_id AND v.job_id = j.id
          WHERE j.company_id = ${companyId}
            AND j.status = 'PUBLISHED'
            AND j.deleted_at IS NULL
            AND v.version_status = 'PUBLISHED'
            AND v.published_at IS NOT NULL
            AND v.application_deadline > ${now}
            AND v.application_deadline <= ${new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)}
        ) AS "expiringSoonJobs",
        (
          SELECT COUNT(*)::int
          FROM applications a
          JOIN jobs j ON j.id = a.job_id
          WHERE j.company_id = ${companyId}
            AND a.applied_at >= ${window.startAt}
            AND a.applied_at < ${window.endAt}
        ) AS "applicationsReceived",
        (
          SELECT COUNT(DISTINCT h.application_id)::int
          FROM application_stage_history h
          JOIN applications a ON a.id = h.application_id
          JOIN jobs j ON j.id = a.job_id
          JOIN recruitment_stages s ON s.id = h.to_stage_id
          WHERE j.company_id = ${companyId}
            AND s.code = 'HIRED'
            AND h.created_at >= ${window.startAt}
            AND h.created_at < ${window.endAt}
        ) AS "hiresCompleted",
        (
          SELECT percentile_cont(0.5) WITHIN GROUP (
            ORDER BY (EXTRACT(EPOCH FROM (h.created_at - a.applied_at)) / 3600.0)::double precision
          )
          FROM application_stage_history h
          JOIN applications a ON a.id = h.application_id
          JOIN jobs j ON j.id = a.job_id
          JOIN recruitment_stages s ON s.id = h.to_stage_id
          WHERE j.company_id = ${companyId}
            AND s.code = 'HIRED'
            AND h.created_at >= ${window.startAt}
            AND h.created_at < ${window.endAt}
        ) AS "medianTimeToHireHours"
    `);
  }

  private stages(companyId: bigint, window: RecruiterAnalyticsWindow) {
    return this.prisma.$queryRaw<StageRow[]>(Prisma.sql`
      WITH cohort AS (
        SELECT a.id, a.current_stage_id, a.applied_at
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE j.company_id = ${companyId}
          AND a.applied_at >= ${window.startAt}
          AND a.applied_at < ${window.endAt}
      ),
      totals AS (
        SELECT COUNT(*)::int AS total FROM cohort
      ),
      current_counts AS (
        SELECT current_stage_id AS stage_id, COUNT(*)::int AS current_count
        FROM cohort
        GROUP BY current_stage_id
      ),
      reached AS (
        SELECT
          h.to_stage_id AS stage_id,
          COUNT(DISTINCT h.application_id)::int AS reached_count,
          percentile_cont(0.5) WITHIN GROUP (
            ORDER BY (EXTRACT(EPOCH FROM (h.created_at - c.applied_at)) / 3600.0)::double precision
          ) AS median_time_to_stage_hours
        FROM application_stage_history h
        JOIN cohort c ON c.id = h.application_id
        WHERE h.created_at < ${window.endAt}
        GROUP BY h.to_stage_id
      )
      SELECT
        s.public_id AS id,
        s.code,
        s.name,
        s.ordinal,
        s.is_terminal AS "isTerminal",
        s.terminal_outcome AS "terminalOutcome",
        COALESCE(cc.current_count, 0)::int AS "currentCount",
        COALESCE(r.reached_count, 0)::int AS "reachedCount",
        CASE
          WHEN t.total = 0 THEN 0::double precision
          ELSE (COALESCE(r.reached_count, 0)::double precision * 100.0 / t.total::double precision)
        END AS "conversionRate",
        r.median_time_to_stage_hours AS "medianTimeToStageHours"
      FROM recruitment_stages s
      CROSS JOIN totals t
      LEFT JOIN current_counts cc ON cc.stage_id = s.id
      LEFT JOIN reached r ON r.stage_id = s.id
      WHERE s.is_active = true
        AND (s.company_id IS NULL OR s.company_id = ${companyId})
      ORDER BY s.ordinal ASC, s.id ASC
    `);
  }

  private scoreDistribution(
    companyId: bigint,
    window: RecruiterAnalyticsWindow,
    rankingPipelineCode: string,
  ) {
    return this.prisma.$queryRaw<ScoreDistributionRow[]>(Prisma.sql`
      WITH cohort AS (
        SELECT a.*
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE j.company_id = ${companyId}
          AND a.applied_at >= ${window.startAt}
          AND a.applied_at < ${window.endAt}
      ),
      valid_scores AS (
        SELECT c.id, mr.overall_score::double precision AS score
        FROM cohort c
        JOIN application_match_runs mr ON mr.id = c.current_match_run_id
        JOIN ai_pipeline_versions pv ON pv.id = mr.pipeline_version_id
        JOIN LATERAL (
          SELECT rpr.id
          FROM resume_parse_runs rpr
          WHERE rpr.resume_version_id = c.resume_version_id
            AND rpr.status = 'SUCCEEDED'
          ORDER BY rpr.created_at DESC, rpr.id DESC
          LIMIT 1
        ) latest_parse ON latest_parse.id = mr.resume_parse_run_id
        WHERE mr.status = 'SUCCEEDED'
          AND mr.overall_score IS NOT NULL
          AND mr.job_version_id = c.job_version_id
          AND pv.code = ${rankingPipelineCode}
      )
      SELECT
        COUNT(v.id)::int AS "analyzedCount",
        (SELECT COUNT(*)::int FROM cohort) - COUNT(v.id)::int AS "unscoredCount",
        COUNT(*) FILTER (WHERE v.score >= 0 AND v.score < 40)::int AS "lowCount",
        COUNT(*) FILTER (WHERE v.score >= 40 AND v.score < 60)::int AS "mediumCount",
        COUNT(*) FILTER (WHERE v.score >= 60 AND v.score < 80)::int AS "highCount",
        COUNT(*) FILTER (WHERE v.score >= 80)::int AS "veryHighCount"
      FROM valid_scores v
    `);
  }

  private missingRequirements(
    companyId: bigint,
    window: RecruiterAnalyticsWindow,
    rankingPipelineCode: string,
  ) {
    return this.prisma.$queryRaw<MissingRequirementRow[]>(Prisma.sql`
      WITH cohort AS (
        SELECT a.*
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE j.company_id = ${companyId}
          AND a.applied_at >= ${window.startAt}
          AND a.applied_at < ${window.endAt}
      ),
      valid_runs AS (
        SELECT c.id AS application_id, mr.id AS match_run_id
        FROM cohort c
        JOIN application_match_runs mr ON mr.id = c.current_match_run_id
        JOIN ai_pipeline_versions pv ON pv.id = mr.pipeline_version_id
        JOIN LATERAL (
          SELECT rpr.id
          FROM resume_parse_runs rpr
          WHERE rpr.resume_version_id = c.resume_version_id
            AND rpr.status = 'SUCCEEDED'
          ORDER BY rpr.created_at DESC, rpr.id DESC
          LIMIT 1
        ) latest_parse ON latest_parse.id = mr.resume_parse_run_id
        WHERE mr.status = 'SUCCEEDED'
          AND mr.job_version_id = c.job_version_id
          AND pv.code = ${rankingPipelineCode}
      )
      SELECT
        s.public_id AS "skillId",
        s.name,
        COUNT(DISTINCT vr.application_id)::int AS "applicationCount"
      FROM valid_runs vr
      JOIN match_skill_results msr ON msr.match_run_id = vr.match_run_id
      JOIN job_version_skills jvs ON jvs.id = msr.job_version_skill_id
      JOIN skills s ON s.id = jvs.skill_id
      WHERE msr.status = 'MISSING'
        AND jvs.is_required = true
      GROUP BY s.id, s.public_id, s.name
      ORDER BY "applicationCount" DESC, s.name ASC
      LIMIT 8
    `);
  }

  private processingFailures(
    companyId: bigint,
    window: RecruiterAnalyticsWindow,
  ) {
    return this.prisma.$queryRaw<FailureRow[]>(Prisma.sql`
      SELECT
        'JOB_INTELLIGENCE'::text AS operation,
        COUNT(*)::int AS "failedCount",
        MAX(jir.created_at) AS "latestFailureAt"
      FROM job_intelligence_runs jir
      JOIN job_versions jv ON jv.id = jir.job_version_id
      JOIN jobs j ON j.id = jv.job_id
      WHERE j.company_id = ${companyId}
        AND jir.status = 'FAILED'
        AND jir.created_at >= ${window.startAt}
        AND jir.created_at < ${window.endAt}
      UNION ALL
      SELECT
        'MATCHING'::text AS operation,
        COUNT(*)::int AS "failedCount",
        MAX(mr.created_at) AS "latestFailureAt"
      FROM application_match_runs mr
      JOIN applications a ON a.id = mr.application_id
      JOIN jobs j ON j.id = a.job_id
      WHERE j.company_id = ${companyId}
        AND mr.status = 'FAILED'
        AND mr.created_at >= ${window.startAt}
        AND mr.created_at < ${window.endAt}
    `);
  }
}
