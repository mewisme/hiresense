import { randomUUID } from 'node:crypto';
import type {
  ApplicationMatchRun,
  AiPipelineVersion,
} from '../../../generated/prisma/client';
import { isPrismaUniqueConstraintError } from '../../../common/utils/prisma-error.util';
import type { CalculatedApplicationMatch } from '../types/application-matching-execution.type';
import { Injectable, Optional } from '@nestjs/common';
import { NotificationPublisher } from '../../notifications/notification.publisher';
import { OPERATIONAL_NOTIFICATION_CODES } from '../../notifications/notification-event.input';
import { Prisma } from '../../../generated/prisma/client';
import { TRANSIENT_AI_ERROR_CODES } from '../../ai-run-recovery/ai-run-recovery.constants';
import {
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_PIPELINE_TYPE,
} from '../constants/matching.constants';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

const applicationMatchRunResultInclude = {
  pipelineVersion: {
    select: {
      id: true,
      publicId: true,
      code: true,
      pipelineType: true,
      semanticVersion: true,
      codeRevision: true,
    },
  },
  resumeParseRun: {
    select: {
      id: true,
      publicId: true,
      pipelineVersionId: true,
      pipelineVersion: { select: { publicId: true } },
      status: true,
      detectedLanguage: true,
      rawOutput: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
    },
  },
  application: { select: { publicId: true } },
  jobVersion: { select: { publicId: true } },
  components: { orderBy: { componentCode: 'asc' as const } },
  skillResults: {
    include: {
      jobVersionSkill: { include: { skill: true } },
      resumeSkill: { include: { skill: true } },
    },
    orderBy: [
      { status: 'asc' as const },
      { jobVersionSkillId: 'asc' as const },
    ],
  },
} satisfies Prisma.ApplicationMatchRunInclude;

export type ApplicationMatchRunResult = Prisma.ApplicationMatchRunGetPayload<{
  include: typeof applicationMatchRunResultInclude;
}>;

export interface CreateApplicationMatchRunInput {
  applicationId: bigint;
  resumeParseRunId: bigint;
  jobVersionId: bigint;
  pipelineVersionId: bigint;
  idempotencyKey: string;
}

export interface PersistMatchScoreComponentInput {
  componentCode: string;
  rawScore: number | null;
  weight: string;
  weightedScore: number | null;
  details?: Prisma.InputJsonValue;
}

export interface PersistMatchSkillResultInput {
  jobVersionSkillId: bigint;
  resumeSkillId: bigint | null;
  status: 'MATCHED' | 'PARTIAL' | 'UNKNOWN' | 'MISSING';
  similarityScore: number | null;
  evidenceText: string | null;
}

export type ClaimedApplicationMatchRun = ApplicationMatchRun & {
  claimToken: string;
  heartbeatAt: Date;
  pipelineVersion: AiPipelineVersion;
};

@Injectable()
export class ApplicationMatchRunsRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  async createOrReusePending(input: CreateApplicationMatchRunInput) {
    const existing = await this.findByIdempotencyKey(input.idempotencyKey);
    if (existing) return existing;
    try {
      return await this.prisma.applicationMatchRun.create({
        data: { ...input, status: 'PENDING' },
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        const winner = await this.findByIdempotencyKey(input.idempotencyKey);
        if (winner) return winner;
      }
      throw error;
    }
  }

  findByIdempotencyKey(idempotencyKey: string) {
    return this.prisma.applicationMatchRun.findUnique({
      where: { idempotencyKey },
    });
  }

  /**
   * Explicit user retry of a FAILED run whose error is not transient (the
   * automatic recovery only revives transient ones). Re-queues the same row
   * under its row lock and spends one slot of the shared recovery attempt
   * counter; a run at the cap, or one recovery gave up on, stays FAILED.
   * Returns the PENDING run, or null when it was not re-queued.
   */
  async requeueNonTransientFailed(
    id: bigint,
    maxAttempts: number,
  ): Promise<ApplicationMatchRun | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ attempts: number; gave_up: boolean }>
      >`
        SELECT COALESCE(x.attempts, 0)::int AS attempts,
               (x.gave_up_at IS NOT NULL) AS gave_up
        FROM application_match_runs r
        LEFT JOIN ai_run_recoveries x
          ON x.run_type = 'APPLICATION_MATCH' AND x.run_id = r.id
        WHERE r.id = ${id} AND r.status = 'FAILED'
          AND NOT (COALESCE(r.error_code, '') = ANY(${[...TRANSIENT_AI_ERROR_CODES]}::text[]))
        FOR UPDATE OF r`;
      const row = rows[0];
      if (!row || row.gave_up || row.attempts >= maxAttempts) return null;
      await tx.$executeRaw`
        INSERT INTO ai_run_recoveries
          (run_type, run_id, attempts, last_error_code, last_attempt_at, next_attempt_at)
        VALUES ('APPLICATION_MATCH', ${id}, ${row.attempts + 1}, 'USER_REQUEUE', now(), NULL)
        ON CONFLICT (run_type, run_id) DO UPDATE SET
          attempts = EXCLUDED.attempts,
          last_error_code = EXCLUDED.last_error_code,
          last_attempt_at = now(),
          next_attempt_at = NULL,
          updated_at = now()`;
      return tx.applicationMatchRun.update({
        where: { id },
        data: {
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          startedAt: null,
          completedAt: null,
        },
      });
    });
  }

  async findApplicationPublicId(applicationId: bigint): Promise<string | null> {
    const application = await this.prisma.application.findUnique({
      where: { id: applicationId },
      select: { publicId: true },
    });
    return application?.publicId ?? null;
  }

  findByPublicId(publicId: string) {
    return this.prisma.applicationMatchRun.findUnique({
      where: { publicId },
      include: applicationMatchRunResultInclude,
    });
  }

  async claim(publicId: string): Promise<ClaimedApplicationMatchRun | null> {
    const claimToken = randomUUID();
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.applicationMatchRun.updateMany({
        where: { publicId, status: 'PENDING' },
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
      const run = await tx.applicationMatchRun.findUniqueOrThrow({
        where: { publicId },
        include: { pipelineVersion: true },
      });
      return { ...run, claimToken, heartbeatAt: now };
    });
  }

  async heartbeat(id: bigint, claimToken: string): Promise<boolean> {
    const result = await this.prisma.applicationMatchRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: { heartbeatAt: new Date() },
    });
    return result.count === 1;
  }

  async resetStaleProcessingToPending(cutoff: Date): Promise<string[]> {
    const rows = await this.prisma.applicationMatchRun.updateManyAndReturn({
      where: {
        status: 'PROCESSING',
        OR: [
          { heartbeatAt: { lte: cutoff } },
          { heartbeatAt: null, startedAt: { lte: cutoff } },
          { heartbeatAt: null, startedAt: null, createdAt: { lte: cutoff } },
        ],
      },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
      },
      select: { publicId: true },
    });
    return rows.map((row) => row.publicId);
  }

  async findPendingPublicIds(take = 200): Promise<string[]> {
    const rows = await this.prisma.applicationMatchRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map((row) => row.publicId);
  }

  markRetryPending(
    id: bigint,
    claimToken: string,
    input: { errorCode: string; errorMessage: string },
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      await tx.applicationMatchRun.update({
        where: { id },
        data: {
          ...input,
          status: 'PENDING',
          claimToken: null,
          heartbeatAt: null,
          startedAt: null,
          completedAt: null,
        },
      });
    });
  }

  markFailed(
    id: bigint,
    claimToken: string,
    input: { errorCode: string; errorMessage: string },
  ): Promise<boolean> {
    return this.withClaim(id, claimToken, async (tx) => {
      const updated = await tx.applicationMatchRun.update({
        where: { id },
        data: {
          ...input,
          status: 'FAILED',
          claimToken: null,
          heartbeatAt: null,
          completedAt: new Date(),
        },
      });
      if (OPERATIONAL_NOTIFICATION_CODES[input.errorCode]) {
        await this.notificationPublisher?.recordEvent(
          {
            eventKey: `processing-failed/APPLICATION_MATCH/${updated.publicId}`,
            type: 'PROCESSING_FAILED',
            payload: {
              sourceType: 'APPLICATION_MATCH',
              runPublicId: updated.publicId,
              errorCode: input.errorCode,
            },
          },
          tx,
        );
      }
    });
  }

  async persistSucceeded(
    id: bigint,
    claimToken: string,
    input: CalculatedApplicationMatch,
    options: { makeCurrent: boolean },
  ): Promise<boolean> {
    // The owning application never changes for a run, so it is read before any
    // lock and locked first, keeping the applications -> runs lock order.
    let lockApplicationId: bigint | undefined;
    if (options.makeCurrent) {
      const owner = await this.prisma.applicationMatchRun.findUnique({
        where: { id },
        select: { applicationId: true },
      });
      if (!owner) return false;
      lockApplicationId = owner.applicationId;
    }
    return this.withClaim(
      id,
      claimToken,
      async (tx) => {
        const { overallScore, components, skillResults } = input;
        if (components.length > 0) {
          await tx.matchScoreComponent.createMany({
            data: components.map((component) => ({
              matchRunId: id,
              componentCode: component.componentCode,
              rawScore:
                component.rawScore == null
                  ? null
                  : new Prisma.Decimal(component.rawScore),
              weight: new Prisma.Decimal(component.weight),
              weightedScore:
                component.weightedScore == null
                  ? null
                  : new Prisma.Decimal(component.weightedScore),
              ...(component.details !== undefined
                ? { details: component.details }
                : {}),
            })),
          });
        }

        if (skillResults.length > 0) {
          await tx.matchSkillResult.createMany({
            data: skillResults.map((result) => ({
              matchRunId: id,
              jobVersionSkillId: result.jobVersionSkillId,
              resumeSkillId: result.resumeSkillId,
              status: result.status,
              similarityScore:
                result.similarityScore == null
                  ? null
                  : new Prisma.Decimal(result.similarityScore),
              evidenceText: result.evidenceText,
            })),
          });
        }
        const run = await tx.applicationMatchRun.update({
          where: { id },
          data: {
            status: 'SUCCEEDED',
            overallScore:
              overallScore == null ? null : new Prisma.Decimal(overallScore),
            completedAt: new Date(),
            claimToken: null,
            heartbeatAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        if (!options.makeCurrent) return;
        await this.promoteIfEligible(tx, run);
      },
      lockApplicationId,
    );
  }

  /**
   * Re-points `applications.current_match_run_id` for an application whose
   * current run is missing or belongs to another snapshot, using the newest
   * already-SUCCEEDED hybrid run of the exact pinned job version + parse run.
   * Re-evaluated under the application lock; history is never rewritten and
   * withdrawn/terminal applications are left alone. Returns whether it moved.
   */
  repairCurrent(applicationId: bigint): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM applications WHERE id = ${applicationId} FOR UPDATE`,
      );
      const application = await tx.application.findUnique({
        where: { id: applicationId },
        include: {
          currentMatchRun: { include: { pipelineVersion: true } },
          currentStage: true,
        },
      });
      if (
        !application ||
        application.withdrawnAt !== null ||
        application.currentStage.isTerminal ||
        application.resumeParseRunId === null ||
        (application.currentMatchRun &&
          application.currentMatchRun.pipelineVersion.code ===
            MATCHING_HYBRID_PIPELINE_CODE &&
          this.isSnapshotCompatible(application, application.currentMatchRun))
      )
        return false;
      const candidate = await tx.applicationMatchRun.findFirst({
        where: {
          applicationId,
          status: 'SUCCEEDED',
          jobVersionId: application.jobVersionId,
          resumeParseRunId: application.resumeParseRunId,
          pipelineVersion: {
            isActive: true,
            code: MATCHING_HYBRID_PIPELINE_CODE,
            pipelineType: MATCHING_PIPELINE_TYPE,
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      if (!candidate) return false;
      await tx.application.update({
        where: { id: applicationId },
        data: { currentMatchRunId: candidate.id },
      });
      return true;
    });
  }

  /**
   * Makes `run` the application's current run when it matches the pinned
   * snapshot and is not older than a current run of that same snapshot. The
   * caller already holds the application row lock.
   */
  private async promoteIfEligible(
    tx: Prisma.TransactionClient,
    run: ApplicationMatchRun,
  ): Promise<void> {
    const [application, pipeline] = await Promise.all([
      tx.application.findUniqueOrThrow({
        where: { id: run.applicationId },
        include: { currentMatchRun: true },
      }),
      tx.aiPipelineVersion.findUnique({
        where: { id: run.pipelineVersionId },
      }),
    ]);
    const current = application.currentMatchRun;
    if (
      application.jobVersionId !== run.jobVersionId ||
      application.resumeParseRunId !== run.resumeParseRunId ||
      !pipeline?.isActive ||
      pipeline.code !== MATCHING_HYBRID_PIPELINE_CODE ||
      // A newer current run only wins when it is for the same snapshot; a
      // current run for another snapshot never blocks the pinned one.
      (current &&
        this.isSnapshotCompatible(application, current) &&
        (current.createdAt > run.createdAt ||
          (current.createdAt.getTime() === run.createdAt.getTime() &&
            current.id > run.id)))
    )
      return;
    await tx.application.update({
      where: { id: application.id },
      data: { currentMatchRunId: run.id },
    });
  }

  private isSnapshotCompatible(
    application: { jobVersionId: bigint; resumeParseRunId: bigint | null },
    run: { jobVersionId: bigint; resumeParseRunId: bigint },
  ): boolean {
    return (
      application.jobVersionId === run.jobVersionId &&
      application.resumeParseRunId === run.resumeParseRunId
    );
  }

  /**
   * Row-locks the run while this worker owns it. With `lockApplicationId` the
   * application row is locked first (applications -> application_match_runs),
   * the same order every other writer of the pointer uses.
   */
  private withClaim(
    id: bigint,
    claimToken: string,
    callback: (tx: Prisma.TransactionClient) => Promise<void>,
    lockApplicationId?: bigint,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      if (lockApplicationId !== undefined)
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM applications WHERE id = ${lockApplicationId} FOR UPDATE`,
        );
      const rows = await tx.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
        SELECT id FROM application_match_runs WHERE id = ${id} AND status = 'PROCESSING'
          AND claim_token = ${claimToken}::uuid FOR UPDATE
      `);
      if (rows.length === 0) return false;
      await callback(tx);
      return true;
    });
  }

  findByIdWithResult(id: bigint) {
    return this.prisma.applicationMatchRun.findUnique({
      where: { id },
      include: applicationMatchRunResultInclude,
    });
  }

  findByPublicIdForApplication(publicId: string, applicationId: bigint) {
    return this.prisma.applicationMatchRun.findFirst({
      where: { publicId, applicationId },
      include: applicationMatchRunResultInclude,
    });
  }

  async findCurrentByApplicationId(
    applicationId: bigint,
  ): Promise<ApplicationMatchRunResult | null> {
    const application = await this.prisma.application.findUnique({
      where: { id: applicationId },
      select: {
        currentMatchRun: { include: applicationMatchRunResultInclude },
      },
    });
    return application?.currentMatchRun ?? null;
  }
}
