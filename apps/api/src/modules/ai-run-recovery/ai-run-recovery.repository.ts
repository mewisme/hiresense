import { Injectable } from '@nestjs/common';
import { AiRunRecovery, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  AiRecoveryGaveUpReason,
  AiRecoveryRunType,
  AiRunRetryType,
  TRANSIENT_AI_ERROR_CODES,
} from './ai-run-recovery.constants';

type Db = PrismaService | Prisma.TransactionClient;
type RunTableType = Exclude<AiRecoveryRunType, 'RESUME_VERSION_UNPARSED'>;

const RUN_TABLES: Record<RunTableType, string> = {
  RESUME_PARSE: 'resume_parse_runs',
  JOB_INTELLIGENCE: 'job_intelligence_runs',
  APPLICATION_MATCH: 'application_match_runs',
  CANDIDATE_RECOMMENDATION: 'candidate_job_recommendation_runs',
  CV_JOB_ASSESSMENT: 'cv_job_assessment_runs',
};

export interface DueFailedRun {
  id: bigint;
  publicId: string;
  errorCode: string;
  attempts: number;
  exhausted: boolean;
}

export interface DueFailedInput {
  now: Date;
  baseDelayMs: number;
  maxAttempts: number;
  windowStart: Date;
  limit: number;
}

@Injectable()
export class AiRunRecoveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  private table(type: RunTableType) {
    return Prisma.raw(RUN_TABLES[type]);
  }

  /**
   * The single stale definition shared by selection, row lock and mutation:
   * a PROCESSING run is stale when its liveness anchor is at or before the
   * cutoff. Parse and job-intelligence runs heartbeat like match runs.
   */
  private stalePredicate(type: RunTableType, cutoff: Date): Prisma.Sql {
    if (
      type === 'RESUME_PARSE' ||
      type === 'JOB_INTELLIGENCE' ||
      type === 'APPLICATION_MATCH'
    )
      return Prisma.sql`(COALESCE(heartbeat_at, started_at, created_at) <= ${cutoff})`;
    return Prisma.sql`heartbeat_at <= ${cutoff}`;
  }

  async findStaleProcessing(
    type: AiRecoveryRunType,
    cutoff: Date,
    take: number,
    db: Db = this.prisma,
  ): Promise<bigint[]> {
    if (type === 'RESUME_VERSION_UNPARSED') {
      throw new Error('findStaleProcessing does not support this run type');
    }
    const table = this.table(type);
    const predicate = this.stalePredicate(type, cutoff);
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM ${table}
      WHERE status = 'PROCESSING' AND ${predicate}
      ORDER BY id LIMIT ${take}`;
    return rows.map((row) => row.id);
  }

  /**
   * Row-locks a run only if it is still stale (re-evaluated under the lock),
   * so a run that heartbeated after selection is skipped without side effects.
   */
  async lockStale(
    type: RunTableType,
    runId: bigint,
    cutoff: Date,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const table = this.table(type);
    const predicate = this.stalePredicate(type, cutoff);
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM ${table}
      WHERE id = ${runId} AND status = 'PROCESSING' AND ${predicate}
      FOR UPDATE`;
    return rows.length === 1;
  }

  async recordAttempt(
    type: AiRecoveryRunType,
    runId: bigint,
    input: {
      errorCode: string | null;
      attemptsAfter: number;
      nextAttemptAt: Date | null;
    },
    db: Db = this.prisma,
  ): Promise<number> {
    const rows = await db.$queryRaw<Array<{ attempts: number }>>`
      INSERT INTO ai_run_recoveries
        (run_type, run_id, attempts, last_error_code, last_attempt_at, next_attempt_at)
      VALUES (${type}, ${runId}, ${input.attemptsAfter}, ${input.errorCode}, now(), ${input.nextAttemptAt})
      ON CONFLICT (run_type, run_id) DO UPDATE SET
        attempts = EXCLUDED.attempts,
        last_error_code = EXCLUDED.last_error_code,
        last_attempt_at = now(),
        next_attempt_at = EXCLUDED.next_attempt_at,
        updated_at = now()
      RETURNING attempts`;
    return rows[0]?.attempts ?? input.attemptsAfter;
  }

  async getAttempts(
    type: AiRecoveryRunType,
    runId: bigint,
    db: Db = this.prisma,
  ): Promise<number> {
    const row = await db.aiRunRecovery.findUnique({
      where: { runType_runId: { runType: type, runId } },
      select: { attempts: true },
    });
    return row?.attempts ?? 0;
  }

  async markGaveUp(
    type: AiRecoveryRunType,
    runId: bigint,
    reason: AiRecoveryGaveUpReason,
    db: Db = this.prisma,
  ): Promise<void> {
    await db.$executeRaw`
      INSERT INTO ai_run_recoveries (run_type, run_id, gave_up_at, gave_up_reason)
      VALUES (${type}, ${runId}, now(), ${reason})
      ON CONFLICT (run_type, run_id) DO UPDATE SET
        gave_up_at = now(),
        gave_up_reason = EXCLUDED.gave_up_reason,
        next_attempt_at = NULL,
        updated_at = now()`;
  }

  /**
   * Fails a run that is still stale at UPDATE time. Returns the public id only
   * when this call changed the row; a run that heartbeated meanwhile is left
   * untouched and yields null.
   */
  async markStaleExhausted(
    type: RunTableType,
    runId: bigint,
    message: string,
    cutoff: Date,
    db: Db = this.prisma,
  ): Promise<string | null> {
    const table = this.table(type);
    const predicate = this.stalePredicate(type, cutoff);
    let extra = Prisma.empty;
    if (
      type === 'APPLICATION_MATCH' ||
      type === 'CV_JOB_ASSESSMENT' ||
      type === 'RESUME_PARSE' ||
      type === 'JOB_INTELLIGENCE'
    ) {
      extra = Prisma.sql`, claim_token = NULL, heartbeat_at = NULL`;
    } else if (type === 'CANDIDATE_RECOMMENDATION') {
      extra = Prisma.sql`, phase = 'COMPLETE', claim_token = NULL, completion = NULL`;
    }
    const rows = await db.$queryRaw<Array<{ public_id: string }>>`
      UPDATE ${table}
      SET status = 'FAILED', error_code = 'AI_RUN_STALE',
          error_message = ${message}, completed_at = now() ${extra}
      WHERE id = ${runId} AND status = 'PROCESSING' AND ${predicate}
      RETURNING public_id`;
    return rows[0]?.public_id ?? null;
  }

  /**
   * Returns a still-stale PROCESSING run to PENDING with the same column
   * semantics as the per-repository bulk resets. Called in the transaction
   * that spent the recovery attempt so the attempt always buys a restart.
   */
  async resetStaleToPending(
    type: RunTableType,
    runId: bigint,
    cutoff: Date,
    db: Db = this.prisma,
  ): Promise<string | null> {
    const table = this.table(type);
    const predicate = this.stalePredicate(type, cutoff);
    let extra = Prisma.empty;
    if (
      type === 'RESUME_PARSE' ||
      type === 'JOB_INTELLIGENCE' ||
      type === 'APPLICATION_MATCH'
    ) {
      extra = Prisma.sql`, started_at = NULL`;
    } else if (type === 'CANDIDATE_RECOMMENDATION') {
      extra = Prisma.sql`, completion = NULL`;
    }
    const rows = await db.$queryRaw<Array<{ public_id: string }>>`
      UPDATE ${table}
      SET status = 'PENDING', claim_token = NULL, heartbeat_at = NULL,
          completed_at = NULL ${extra}
      WHERE id = ${runId} AND status = 'PROCESSING' AND ${predicate}
      RETURNING public_id`;
    return rows[0]?.public_id ?? null;
  }

  async findDueFailed(
    type: AiRunRetryType,
    input: DueFailedInput,
    db: Prisma.TransactionClient,
  ): Promise<DueFailedRun[]> {
    const table = this.table(type);
    let guard: Prisma.Sql;
    if (type === 'RESUME_PARSE') {
      guard = Prisma.sql`AND NOT EXISTS (SELECT 1 FROM resume_parse_runs n WHERE n.resume_version_id = r.resume_version_id AND n.id > r.id)`;
    } else if (type === 'JOB_INTELLIGENCE') {
      guard = Prisma.sql`AND NOT EXISTS (SELECT 1 FROM job_intelligence_runs n WHERE n.job_version_id = r.job_version_id AND n.id > r.id)`;
    } else {
      guard = Prisma.sql`
        AND EXISTS (
          SELECT 1 FROM applications a
          JOIN recruitment_stages s ON s.id = a.current_stage_id
          WHERE a.id = r.application_id AND a.withdrawn_at IS NULL
            AND s.is_terminal = false
            AND a.job_version_id = r.job_version_id
            AND a.resume_parse_run_id = r.resume_parse_run_id)
        AND EXISTS (
          SELECT 1 FROM ai_pipeline_versions p
          WHERE p.id = r.pipeline_version_id AND p.is_active)
        AND NOT EXISTS (
          SELECT 1 FROM application_match_runs n
          WHERE n.application_id = r.application_id
            AND n.pipeline_version_id = r.pipeline_version_id
            AND n.status = 'SUCCEEDED')`;
    }
    const rows = await db.$queryRaw<
      Array<{
        id: bigint;
        public_id: string;
        error_code: string;
        attempts: number;
        exhausted: boolean;
      }>
    >`
      SELECT r.id, r.public_id, r.error_code,
             COALESCE(x.attempts, 0)::int AS attempts,
             (COALESCE(x.attempts, 0) >= ${input.maxAttempts}) AS exhausted
      FROM ${table} r
      LEFT JOIN ai_run_recoveries x ON x.run_type = ${type} AND x.run_id = r.id
      WHERE r.status = 'FAILED'
        AND r.error_code = ANY(${[...TRANSIENT_AI_ERROR_CODES]}::text[])
        AND r.completed_at >= ${input.windowStart}
        AND x.gave_up_at IS NULL
        AND (
          COALESCE(x.attempts, 0) >= ${input.maxAttempts}
          OR COALESCE(x.next_attempt_at, r.completed_at + ${input.baseDelayMs}::double precision * interval '1 millisecond') <= ${input.now}
        )
        ${guard}
      ORDER BY r.completed_at, r.id
      LIMIT ${input.limit}
      FOR UPDATE OF r SKIP LOCKED`;
    return rows.map((row) => ({
      id: row.id,
      publicId: row.public_id,
      errorCode: row.error_code,
      attempts: row.attempts,
      exhausted: row.exhausted,
    }));
  }

  async requeueFailed(
    type: AiRunRetryType,
    runId: bigint,
    db: Db = this.prisma,
  ): Promise<boolean> {
    const table = this.table(type);
    const extra =
      type === 'APPLICATION_MATCH' ||
      type === 'RESUME_PARSE' ||
      type === 'JOB_INTELLIGENCE'
        ? Prisma.sql`, claim_token = NULL, heartbeat_at = NULL`
        : Prisma.empty;
    const count = await db.$executeRaw`
      UPDATE ${table}
      SET status = 'PENDING', started_at = NULL, completed_at = NULL ${extra}
      WHERE id = ${runId} AND status = 'FAILED'`;
    return count === 1;
  }

  async findUnparsedResumeVersions(
    input: {
      now: Date;
      baseDelayMs: number;
      maxAttempts: number;
      windowStart: Date;
      minAgeMs: number;
      limit: number;
    },
    db: Db = this.prisma,
  ): Promise<Array<{ id: bigint; attempts: number }>> {
    const rows = await db.$queryRaw<Array<{ id: bigint; attempts: number }>>`
      SELECT rv.id, COALESCE(x.attempts, 0)::int AS attempts
      FROM resume_versions rv
      JOIN resumes r ON r.id = rv.resume_id AND r.deleted_at IS NULL
      LEFT JOIN ai_run_recoveries x
        ON x.run_type = 'RESUME_VERSION_UNPARSED' AND x.run_id = rv.id
      WHERE rv.created_at >= ${input.windowStart}
        AND rv.created_at <= ${input.now}::timestamptz - ${input.minAgeMs}::double precision * interval '1 millisecond'
        AND NOT EXISTS (SELECT 1 FROM resume_parse_runs p WHERE p.resume_version_id = rv.id)
        AND (
          r.current_version_id = rv.id
          OR EXISTS (SELECT 1 FROM applications a WHERE a.resume_version_id = rv.id AND a.withdrawn_at IS NULL)
        )
        AND x.gave_up_at IS NULL
        AND COALESCE(x.attempts, 0) < ${input.maxAttempts}
        AND COALESCE(x.next_attempt_at, ${input.now}) <= ${input.now}
      ORDER BY rv.id
      LIMIT ${input.limit}`;
    return rows;
  }

  async findByRuns(
    pairs: Array<{ type: AiRunRetryType; id: bigint }>,
    db: Db = this.prisma,
  ): Promise<Map<string, AiRunRecovery>> {
    const map = new Map<string, AiRunRecovery>();
    if (pairs.length === 0) return map;
    const rows = await db.aiRunRecovery.findMany({
      where: {
        OR: pairs.map((pair) => ({ runType: pair.type, runId: pair.id })),
      },
    });
    for (const row of rows) map.set(`${row.runType}:${row.runId}`, row);
    return map;
  }

  async requeueFailedByPublicId(
    type: AiRunRetryType,
    publicId: string,
    db: Prisma.TransactionClient,
  ): Promise<
    | { id: bigint; previousErrorCode: string | null }
    | 'NOT_FOUND'
    | 'NOT_FAILED'
  > {
    const table = this.table(type);
    const rows = await db.$queryRaw<
      Array<{ id: bigint; status: string; error_code: string | null }>
    >`
      SELECT id, status, error_code FROM ${table}
      WHERE public_id = ${publicId} FOR UPDATE`;
    const run = rows[0];
    if (!run) return 'NOT_FOUND';
    if (run.status !== 'FAILED') return 'NOT_FAILED';
    await this.requeueFailed(type, run.id, db);
    await db.$executeRaw`
      UPDATE ai_run_recoveries
      SET attempts = 0, gave_up_at = NULL, gave_up_reason = NULL,
          next_attempt_at = NULL, updated_at = now()
      WHERE run_type = ${type} AND run_id = ${run.id}`;
    return { id: run.id, previousErrorCode: run.error_code };
  }

  async findMatchRunApplicationPublicId(
    runPublicId: string,
    db: Db = this.prisma,
  ): Promise<string | null> {
    const run = await db.applicationMatchRun.findUnique({
      where: { publicId: runPublicId },
      select: { application: { select: { publicId: true } } },
    });
    return run?.application.publicId ?? null;
  }

  async countGaveUp(db: Db = this.prisma): Promise<Record<string, number>> {
    const rows = await db.$queryRaw<Array<{ run_type: string; count: number }>>`
      SELECT run_type, count(*)::int AS count FROM ai_run_recoveries
      WHERE gave_up_at IS NOT NULL GROUP BY run_type`;
    return Object.fromEntries(rows.map((row) => [row.run_type, row.count]));
  }

  async pruneIdle(olderThan: Date, db: Db = this.prisma): Promise<number> {
    return db.$executeRaw`
      DELETE FROM ai_run_recoveries
      WHERE gave_up_at IS NULL AND updated_at < ${olderThan}`;
  }
}
