import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { NotificationPublisher } from '../../notifications/notification.publisher';
import { OPERATIONAL_NOTIFICATION_CODES } from '../../notifications/notification-event.input';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobIntelligenceRunInput {
  jobVersionId: bigint;
  pipelineVersionId: bigint;
  requestedByUserId: bigint;
  sourceSnapshot: Prisma.InputJsonValue;
  sourceHash: string;
  dictionaryHash: string;
}

export interface CompleteJobIntelligenceRunInput {
  rawOutput: Prisma.InputJsonValue;
  detectedLanguage?: string | null;
  warnings?: Prisma.InputJsonValue;
  completedAt?: Date;
}

export interface FailJobIntelligenceRunInput {
  errorCode: string;
  errorMessage: string;
  completedAt?: Date;
}

export interface ClaimedJobIntelligenceRun {
  id: bigint;
  publicId: string;
  claimToken: string;
  startedAt: Date;
}

function staleWhere(cutoff: Date): Prisma.JobIntelligenceRunWhereInput {
  return {
    OR: [
      { heartbeatAt: { lte: cutoff } },
      { heartbeatAt: null, startedAt: { lte: cutoff } },
      { heartbeatAt: null, startedAt: null, createdAt: { lte: cutoff } },
    ],
  };
}

@Injectable()
export class JobIntelligenceRunsRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  create(input: CreateJobIntelligenceRunInput, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.create({
      data: { ...input, status: 'PENDING' },
    });
  }

  findByIdWithPipeline(id: bigint, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.findUnique({
      where: { id },
      include: {
        pipelineVersion: true,
        jobVersion: { select: { publicId: true } },
      },
    });
  }

  findByPublicIdWithPipeline(publicId: string, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.findUnique({
      where: { publicId },
      include: {
        pipelineVersion: true,
        jobVersion: { select: { publicId: true } },
      },
    });
  }

  findLatestByJobVersionId(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.findFirst({
      where: { jobVersionId },
      include: {
        pipelineVersion: true,
        jobVersion: { select: { publicId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findLatestByJobVersionAndPipeline(
    jobVersionId: bigint,
    pipelineVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.jobIntelligenceRun.findFirst({
      where: { jobVersionId, pipelineVersionId },
      include: {
        pipelineVersion: true,
        jobVersion: { select: { publicId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Atomic PENDING -> PROCESSING. The returned token fences every later write
   * of this worker; null when the run is not claimable (owned, done, missing).
   */
  async claim(
    publicId: string,
    db: DbClient = this.prisma,
  ): Promise<ClaimedJobIntelligenceRun | null> {
    const claimToken = randomUUID();
    const now = new Date();
    const rows = await db.jobIntelligenceRun.updateManyAndReturn({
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
      select: { id: true, publicId: true },
    });
    const row = rows[0];
    return row
      ? { id: row.id, publicId: row.publicId, claimToken, startedAt: now }
      : null;
  }

  async heartbeat(
    id: bigint,
    claimToken: string,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: { heartbeatAt: new Date() },
    });
    return result.count === 1;
  }

  async markSucceeded(
    id: bigint,
    claimToken: string,
    input: CompleteJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'SUCCEEDED',
        claimToken: null,
        heartbeatAt: null,
        rawOutput: input.rawOutput,
        detectedLanguage: input.detectedLanguage ?? null,
        warnings: input.warnings,
        completedAt: input.completedAt ?? new Date(),
        errorCode: null,
        errorMessage: null,
      },
    });
    return result.count === 1;
  }

  /** Fails a run this worker owns. */
  markFailed(
    id: bigint,
    claimToken: string,
    input: FailJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    return this.failWhere(id, { status: 'PROCESSING', claimToken }, input, db);
  }

  /** Fails a run nobody has claimed yet (precondition failures before work). */
  markFailedUnclaimed(
    id: bigint,
    input: FailJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    return this.failWhere(id, { status: 'PENDING' }, input, db);
  }

  /**
   * Supersedes an in-flight run whose liveness anchor is at or before
   * `cutoff`; staleness is re-checked by the UPDATE itself, so a run that
   * heartbeated meanwhile is left alone.
   */
  markStaleFailed(
    id: bigint,
    cutoff: Date,
    input: FailJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    return this.failWhere(
      id,
      { status: { in: ['PENDING', 'PROCESSING'] }, ...staleWhere(cutoff) },
      input,
      db,
    );
  }

  private failWhere(
    id: bigint,
    where: Prisma.JobIntelligenceRunWhereInput,
    input: FailJobIntelligenceRunInput,
    db: DbClient,
  ) {
    const execute = async (tx: Prisma.TransactionClient) => {
      const result = await tx.jobIntelligenceRun.updateMany({
        where: { id, ...where },
        data: {
          status: 'FAILED',
          claimToken: null,
          heartbeatAt: null,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
          completedAt: input.completedAt ?? new Date(),
        },
      });
      if (
        result.count === 1 &&
        OPERATIONAL_NOTIFICATION_CODES[input.errorCode]
      ) {
        const run = await tx.jobIntelligenceRun.findUnique({
          where: { id },
          select: { publicId: true },
        });
        if (run) {
          await this.notificationPublisher?.recordEvent(
            {
              eventKey: `processing-failed/JOB_INTELLIGENCE/${run.publicId}`,
              type: 'PROCESSING_FAILED',
              payload: {
                sourceType: 'JOB_INTELLIGENCE',
                runPublicId: run.publicId,
                errorCode: input.errorCode,
              },
            },
            tx,
          );
        }
      }
      return result.count === 1;
    };

    if ('$transaction' in db) {
      return (db as PrismaService).$transaction(execute);
    }
    return execute(db as Prisma.TransactionClient);
  }

  async markRetryPending(
    id: bigint,
    claimToken: string,
    input: { errorCode: string; errorMessage: string },
    db: DbClient = this.prisma,
  ) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
      },
    });
    return result.count === 1;
  }

  /**
   * Bulk reset of PROCESSING runs whose liveness anchor
   * COALESCE(heartbeat_at, started_at, created_at) is at or before `cutoff`.
   * Staleness is evaluated by the UPDATE, never from an earlier read.
   */
  async resetStaleProcessingToPending(
    cutoff: Date,
    db: DbClient = this.prisma,
  ): Promise<string[]> {
    const rows = await db.jobIntelligenceRun.updateManyAndReturn({
      where: { status: 'PROCESSING', ...staleWhere(cutoff) },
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

  async findPendingIds(
    take = 200,
    db: DbClient = this.prisma,
  ): Promise<string[]> {
    const rows = await db.jobIntelligenceRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map((row) => row.publicId);
  }
}
