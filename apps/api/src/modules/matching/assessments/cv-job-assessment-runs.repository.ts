import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

const runInclude = {
  resumeVersion: { select: { publicId: true } },
  resumeParseRun: { select: { publicId: true } },
  jobVersion: { select: { publicId: true } },
} satisfies Prisma.CvJobAssessmentRunInclude;

export type CvJobAssessmentRun = Prisma.CvJobAssessmentRunGetPayload<{
  include: typeof runInclude;
}>;

export interface CreateCvJobAssessmentRunInput {
  candidateProfileId: bigint;
  resumeId: bigint;
  resumeVersionId: bigint;
  resumeParseRunId: bigint;
  jobVersionId: bigint;
  assessmentKey: string;
  inputHash: string;
  expectedProfile: Prisma.InputJsonObject;
  sourceEvidence: Prisma.InputJsonObject;
}

export interface CvJobAssessmentFailureInput {
  errorCode: string;
  errorMessage: string;
}

export interface PreviewTarget {
  jobVersionId: bigint;
  jobVersionPublicId: string;
  resumeVersionId: bigint;
  resumeVersionPublicId: string;
  resumeId: bigint;
}

const applicationTargetSelect = {
  id: true,
  publicId: true,
  candidateProfileId: true,
  jobVersionId: true,
  resumeVersionId: true,
  resumeParseRunId: true,
  currentAssessmentRunId: true,
  jobVersion: { select: { publicId: true } },
  resumeVersion: { select: { publicId: true, resumeId: true } },
} satisfies Prisma.ApplicationSelect;

export type ApplicationAssessmentTarget = Prisma.ApplicationGetPayload<{
  select: typeof applicationTargetSelect;
}>;

@Injectable()
export class CvJobAssessmentRunsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Race-safe INSERT-or-find on (candidate, assessment key). */
  async createOrFind(
    input: CreateCvJobAssessmentRunInput,
    db: DbClient = this.prisma,
  ): Promise<CvJobAssessmentRun> {
    return db.cvJobAssessmentRun.upsert({
      where: {
        candidateProfileId_assessmentKey: {
          candidateProfileId: input.candidateProfileId,
          assessmentKey: input.assessmentKey,
        },
      },
      create: input,
      update: {},
      include: runInclude,
    });
  }

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.cvJobAssessmentRun.findUnique({
      where: { id },
      include: runInclude,
    });
  }

  findByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.cvJobAssessmentRun.findUnique({
      where: { publicId },
      include: runInclude,
    });
  }

  findOwnedByKey(
    candidateProfileId: bigint,
    assessmentKey: string,
    db: DbClient = this.prisma,
  ) {
    return db.cvJobAssessmentRun.findUnique({
      where: {
        candidateProfileId_assessmentKey: { candidateProfileId, assessmentKey },
      },
      include: runInclude,
    });
  }

  /** Newest SUCCEEDED, else newest in-flight, else newest failed run of the pair. */
  async findLatestForPair(
    pair: {
      candidateProfileId: bigint;
      jobVersionId: bigint;
      resumeParseRunId: bigint;
    },
    db: DbClient = this.prisma,
  ) {
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    for (const status of [
      ['SUCCEEDED'],
      ['PENDING', 'PROCESSING'],
      ['FAILED'],
    ]) {
      const run = await db.cvJobAssessmentRun.findFirst({
        where: { ...pair, status: { in: status } },
        orderBy,
        include: runInclude,
      });
      if (run) return run;
    }
    return null;
  }

  /** PENDING -> PROCESSING; null when someone else holds or finished the run. */
  async claim(
    where: { id: bigint } | { publicId: string },
  ): Promise<(CvJobAssessmentRun & { claimToken: string }) | null> {
    const claimToken = randomUUID();
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.cvJobAssessmentRun.updateMany({
        where: { ...where, status: 'PENDING' },
        data: {
          status: 'PROCESSING',
          claimToken,
          heartbeatAt: now,
          startedAt: now,
          completedAt: null,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (result.count !== 1) return null;
      const run = await tx.cvJobAssessmentRun.findFirst({
        where: { ...where, claimToken },
        include: runInclude,
      });
      return run ? { ...run, claimToken } : null;
    });
  }

  async heartbeat(id: bigint, claimToken: string): Promise<boolean> {
    const result = await this.prisma.cvJobAssessmentRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: { heartbeatAt: new Date() },
    });
    return result.count === 1;
  }

  async markSucceeded(
    id: bigint,
    claimToken: string,
    assessment: Prisma.InputJsonObject,
  ): Promise<boolean> {
    const now = new Date();
    const result = await this.prisma.cvJobAssessmentRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'SUCCEEDED',
        assessment,
        claimToken: null,
        heartbeatAt: null,
        completedAt: now,
        errorCode: null,
        errorMessage: null,
      },
    });
    return result.count === 1;
  }

  /** Imports a validated historical checkpoint without any inference. */
  async markSucceededFromCheckpoint(
    id: bigint,
    assessment: Prisma.InputJsonObject,
  ): Promise<boolean> {
    const now = new Date();
    const result = await this.prisma.cvJobAssessmentRun.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'SUCCEEDED',
        assessment,
        claimToken: null,
        heartbeatAt: null,
        startedAt: now,
        completedAt: now,
        errorCode: null,
        errorMessage: null,
      },
    });
    return result.count === 1;
  }

  async markFailed(
    id: bigint,
    claimToken: string,
    input: CvJobAssessmentFailureInput,
  ): Promise<boolean> {
    const result = await this.prisma.cvJobAssessmentRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'FAILED',
        claimToken: null,
        heartbeatAt: null,
        completedAt: new Date(),
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
      },
    });
    return result.count === 1;
  }

  async markRetryPending(
    id: bigint,
    claimToken: string,
    input: CvJobAssessmentFailureInput,
  ): Promise<boolean> {
    const result = await this.prisma.cvJobAssessmentRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        completedAt: null,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
      },
    });
    return result.count === 1;
  }

  /** FAILED -> PENDING for an explicit, bounded retry. */
  async requeueFailed(id: bigint, db: DbClient = this.prisma) {
    const result = await db.cvJobAssessmentRun.updateMany({
      where: { id, status: 'FAILED' },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
      },
    });
    return result.count === 1;
  }

  async resetStaleProcessingToPending(cutoff: Date): Promise<string[]> {
    const rows = await this.prisma.cvJobAssessmentRun.updateManyAndReturn({
      where: { status: 'PROCESSING', heartbeatAt: { lte: cutoff } },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        completedAt: null,
      },
      select: { publicId: true },
    });
    return rows.map((row) => row.publicId);
  }

  async findPendingIds(take = 200): Promise<string[]> {
    const rows = await this.prisma.cvJobAssessmentRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
    return rows.map((row) => row.publicId);
  }

  /**
   * Points the application at the run only while the application is still on
   * the run's exact (candidate, job version, parse run) and does not already
   * hold a SUCCEEDED assessment of its own. Returns whether the row now points
   * at the run.
   */
  async attachToApplication(
    applicationId: bigint,
    run: {
      id: bigint;
      candidateProfileId: bigint;
      jobVersionId: bigint;
      resumeParseRunId: bigint;
    },
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const count = await db.$executeRaw`
      UPDATE applications a
      SET current_assessment_run_id = ${run.id}
      WHERE a.id = ${applicationId}
        AND a.candidate_profile_id = ${run.candidateProfileId}
        AND a.job_version_id = ${run.jobVersionId}
        AND a.resume_parse_run_id = ${run.resumeParseRunId}
        AND (
          a.current_assessment_run_id IS NULL
          OR a.current_assessment_run_id = ${run.id}
          OR NOT EXISTS (
            SELECT 1 FROM cv_job_assessment_runs r
            WHERE r.id = a.current_assessment_run_id AND r.status = 'SUCCEEDED'
          )
        )`;
    if (count === 1) return true;
    const row = await db.application.findUnique({
      where: { id: applicationId },
      select: { currentAssessmentRunId: true },
    });
    return row?.currentAssessmentRunId === run.id;
  }

  findCurrentForApplication(applicationId: bigint, db: DbClient = this.prisma) {
    return db.application
      .findUnique({
        where: { id: applicationId },
        select: { currentAssessmentRun: { include: runInclude } },
      })
      .then((row) => row?.currentAssessmentRun ?? null);
  }

  /** Recovery bookkeeping used to bound explicit retries. */
  async getRecoveryState(runId: bigint, db: DbClient = this.prisma) {
    const row = await db.aiRunRecovery.findUnique({
      where: {
        runType_runId: { runType: 'CV_JOB_ASSESSMENT', runId },
      },
      select: { attempts: true, gaveUpAt: true },
    });
    return { attempts: row?.attempts ?? 0, gaveUp: row?.gaveUpAt != null };
  }

  async recordRetryAttempt(
    runId: bigint,
    attemptsAfter: number,
    errorCode: string | null,
    db: DbClient = this.prisma,
  ): Promise<void> {
    await db.$executeRaw`
      INSERT INTO ai_run_recoveries
        (run_type, run_id, attempts, last_error_code, last_attempt_at)
      VALUES ('CV_JOB_ASSESSMENT', ${runId}, ${attemptsAfter}, ${errorCode}, now())
      ON CONFLICT (run_type, run_id) DO UPDATE SET
        attempts = EXCLUDED.attempts,
        last_error_code = EXCLUDED.last_error_code,
        last_attempt_at = now(),
        updated_at = now()`;
  }

  findCandidateProfileId(userId: bigint, db: DbClient = this.prisma) {
    return db.candidateProfile
      .findUnique({ where: { userId }, select: { id: true } })
      .then((row) => row?.id ?? null);
  }

  /** Read-only twin of the apply-time eligibility: published job + owned active CV. */
  async findPreviewTarget(
    candidateProfileId: bigint,
    jobPublicId: string,
    resumeVersionPublicId: string,
    db: DbClient = this.prisma,
  ): Promise<PreviewTarget | null> {
    const rows = await db.$queryRaw<PreviewTarget[]>(Prisma.sql`
      SELECT jv.id AS "jobVersionId", jv.public_id AS "jobVersionPublicId",
             rv.id AS "resumeVersionId", rv.public_id AS "resumeVersionPublicId",
             rv.resume_id AS "resumeId"
      FROM jobs j
      JOIN companies c ON c.id = j.company_id
      JOIN job_versions jv ON jv.id = j.current_published_version_id
      JOIN resume_versions rv ON rv.public_id = ${resumeVersionPublicId}
      JOIN resumes r ON r.id = rv.resume_id
      JOIN file_objects fo ON fo.id = rv.file_object_id
      WHERE j.public_id = ${jobPublicId}
        AND j.status = 'PUBLISHED'
        AND j.deleted_at IS NULL
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
        AND jv.job_id = j.id
        AND jv.version_status = 'PUBLISHED'
        AND jv.published_at IS NOT NULL
        AND (jv.application_deadline IS NULL OR jv.application_deadline > CURRENT_TIMESTAMP)
        AND r.candidate_profile_id = ${candidateProfileId}
        AND r.deleted_at IS NULL
        AND fo.status = 'ACTIVE'
        AND fo.deleted_at IS NULL
      LIMIT 1`);
    return rows[0] ?? null;
  }

  findCandidateApplicationTarget(
    applicationPublicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId: applicationPublicId, candidateProfileId },
      select: applicationTargetSelect,
    });
  }

  findRecruiterApplicationTarget(
    applicationPublicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId: applicationPublicId, job: { companyId } },
      select: applicationTargetSelect,
    });
  }

  findApplicationTargetById(id: bigint, db: DbClient = this.prisma) {
    return db.application.findUnique({
      where: { id },
      select: applicationTargetSelect,
    });
  }
}
