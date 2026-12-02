import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { NotificationPublisher } from '../../notifications/notification.publisher';
import { OPERATIONAL_NOTIFICATION_CODES } from '../../notifications/notification-event.input';
import type { ResumeAnalysisPart, ResumeAnalysisStage } from '@hiresense/types';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export type ResumeParseRunWithResult = Prisma.ResumeParseRunGetPayload<{
  include: {
    pipelineVersion: true;
    resumeVersion: { select: { publicId: true } };
    skills: { include: { skill: true } };
    experiences: true;
    educations: true;
  };
}>;

export interface CreateResumeParseRunInput {
  resumeVersionId: bigint;
  pipelineVersionId: bigint;
}

export interface CompleteResumeParseRunInput {
  rawText: string;
  rawOutput?: Prisma.InputJsonValue;
  detectedLanguage?: string | null;
  warnings?: Prisma.InputJsonValue;
  completedAt?: Date;
}

export interface FailResumeParseRunInput {
  errorCode: string;
  errorMessage: string;
  completedAt?: Date;
}

export interface ClaimedResumeParseRun {
  id: bigint;
  publicId: string;
  claimToken: string;
  startedAt: Date;
}

function staleWhere(cutoff: Date): Prisma.ResumeParseRunWhereInput {
  return {
    OR: [
      { heartbeatAt: { lte: cutoff } },
      { heartbeatAt: null, startedAt: { lte: cutoff } },
      { heartbeatAt: null, startedAt: null, createdAt: { lte: cutoff } },
    ],
  };
}

@Injectable()
export class ResumeParseRunsRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  create(input: CreateResumeParseRunInput, db: DbClient = this.prisma) {
    return db.resumeParseRun.create({
      data: {
        resumeVersionId: input.resumeVersionId,
        pipelineVersionId: input.pipelineVersionId,
        status: 'PENDING',
      },
    });
  }

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.resumeParseRun.findUnique({ where: { id } });
  }

  findByPublicIdWithPipeline(publicId: string, db: DbClient = this.prisma) {
    return db.resumeParseRun.findUnique({
      where: { publicId },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  findByIdWithResult(
    id: bigint,
    db: DbClient = this.prisma,
  ): Promise<ResumeParseRunWithResult | null> {
    return db.resumeParseRun.findUnique({
      where: { id },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
        skills: { include: { skill: true }, orderBy: { createdAt: 'asc' } },
        experiences: { orderBy: { ordinal: 'asc' } },
        educations: { orderBy: { ordinal: 'asc' } },
      },
    });
  }

  findByPublicIdWithResult(publicId: string, db: DbClient = this.prisma) {
    return db.resumeParseRun.findUnique({
      where: { publicId },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
        skills: { include: { skill: true }, orderBy: { createdAt: 'asc' } },
        experiences: { orderBy: { ordinal: 'asc' } },
        educations: { orderBy: { ordinal: 'asc' } },
      },
    });
  }

  findLatestByResumeVersionId(
    resumeVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resumeParseRun.findFirst({
      where: { resumeVersionId },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
        skills: { include: { skill: true }, orderBy: { createdAt: 'asc' } },
        experiences: { orderBy: { ordinal: 'asc' } },
        educations: { orderBy: { ordinal: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findLatestByResumeVersionAndPipeline(
    resumeVersionId: bigint,
    pipelineVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resumeParseRun.findFirst({
      where: { resumeVersionId, pipelineVersionId },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Latest run (any status, any pipeline) per resume version, for status display. */
  findLatestSummariesByResumeVersionIds(
    resumeVersionIds: bigint[],
    db: DbClient = this.prisma,
  ) {
    if (!resumeVersionIds.length) return Promise.resolve([]);
    return db.resumeParseRun.findMany({
      where: { resumeVersionId: { in: resumeVersionIds } },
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
  }

  /**
   * Latest succeeded run per resume version that has a stored profile; the
   * newest analysis a recruiter may adopt for an application.
   */
  findLatestProfiledSucceededByResumeVersionIds(
    resumeVersionIds: bigint[],
    db: DbClient = this.prisma,
  ) {
    if (!resumeVersionIds.length) return Promise.resolve([]);
    return db.resumeParseRun.findMany({
      where: {
        resumeVersionId: { in: resumeVersionIds },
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
  }

  findLatestSucceededByResumeVersionId(
    resumeVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resumeParseRun.findFirst({
      where: { resumeVersionId, status: 'SUCCEEDED' },
      include: {
        pipelineVersion: true,
        resumeVersion: { select: { publicId: true } },
        skills: { include: { skill: true }, orderBy: { createdAt: 'asc' } },
        experiences: { orderBy: { ordinal: 'asc' } },
        educations: { orderBy: { ordinal: 'asc' } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * Atomic PENDING -> PROCESSING. The returned token fences every later write
   * of this worker; null when the run is not claimable (owned, done, missing).
   */
  async claim(
    publicId: string,
    db: DbClient = this.prisma,
  ): Promise<ClaimedResumeParseRun | null> {
    const claimToken = randomUUID();
    const now = new Date();
    const rows = await db.resumeParseRun.updateManyAndReturn({
      where: { publicId, status: 'PENDING' },
      data: {
        status: 'PROCESSING',
        claimToken,
        heartbeatAt: now,
        startedAt: now,
        completedAt: null,
        errorCode: null,
        progressStage: 'READING',
        progressPercent: 2,
        progressParts: [],
        progressCounts: {},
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
    const result = await db.resumeParseRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: { heartbeatAt: new Date() },
    });
    return result.count === 1;
  }

  /**
   * Row-locks the run while this worker still owns it. Call first inside a
   * transaction that writes child rows so a recovered run cannot be mixed
   * with this worker's results.
   */
  async lockClaim(
    id: bigint,
    claimToken: string,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM resume_parse_runs
      WHERE id = ${id} AND status = 'PROCESSING'
        AND claim_token = ${claimToken}::uuid
      FOR UPDATE`;
    return rows.length === 1;
  }

  /**
   * Monotonic: only raises progress of a run this worker owns (`parts` =
   * finished analysis parts at that moment). Returns whether it changed.
   */
  async markProgress(
    id: bigint,
    claimToken: string,
    stage: ResumeAnalysisStage,
    percent: number,
    parts: readonly ResumeAnalysisPart[] = [],
    counts: Partial<Record<ResumeAnalysisPart, number>> = {},
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const clamped = Math.min(99, Math.max(0, Math.round(percent)));
    const result = await db.resumeParseRun.updateMany({
      where: {
        id,
        status: 'PROCESSING',
        claimToken,
        OR: [{ progressPercent: null }, { progressPercent: { lt: clamped } }],
      },
      data: {
        progressStage: stage,
        progressPercent: clamped,
        progressParts: [...parts],
        progressCounts: { ...counts },
      },
    });
    return result.count === 1;
  }

  async markSucceeded(
    id: bigint,
    claimToken: string,
    input: CompleteResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'SUCCEEDED',
        claimToken: null,
        heartbeatAt: null,
        rawText: input.rawText,
        detectedLanguage: input.detectedLanguage ?? null,
        completedAt: input.completedAt ?? new Date(),
        errorCode: null,
        progressStage: null,
        progressPercent: null,
        errorMessage: null,
        ...(input.rawOutput !== undefined
          ? { rawOutput: input.rawOutput }
          : {}),
        ...(input.warnings !== undefined ? { warnings: input.warnings } : {}),
      },
    });
    return result.count === 1;
  }

  /** Fails a run this worker owns. */
  markFailed(
    id: bigint,
    claimToken: string,
    input: FailResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    return this.failWhere(id, { status: 'PROCESSING', claimToken }, input, db);
  }

  /** Fails a run nobody has claimed yet (precondition failures before work). */
  markFailedUnclaimed(
    id: bigint,
    input: FailResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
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
    input: FailResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    return this.failWhere(
      id,
      { status: { in: ['PENDING', 'PROCESSING'] }, ...staleWhere(cutoff) },
      input,
      db,
    );
  }

  private failWhere(
    id: bigint,
    where: Prisma.ResumeParseRunWhereInput,
    input: FailResumeParseRunInput,
    db: DbClient,
  ): Promise<boolean> {
    const execute = async (tx: Prisma.TransactionClient) => {
      const result = await tx.resumeParseRun.updateMany({
        where: { id, ...where },
        data: {
          status: 'FAILED',
          claimToken: null,
          heartbeatAt: null,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
          completedAt: input.completedAt ?? new Date(),
          progressStage: null,
          progressPercent: null,
        },
      });
      if (
        result.count === 1 &&
        OPERATIONAL_NOTIFICATION_CODES[input.errorCode]
      ) {
        const run = await tx.resumeParseRun.findUnique({
          where: { id },
          select: { publicId: true },
        });
        if (run) {
          await this.notificationPublisher?.recordEvent(
            {
              eventKey: `processing-failed/RESUME_PARSE/${run.publicId}`,
              type: 'PROCESSING_FAILED',
              payload: {
                sourceType: 'RESUME_PARSE',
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
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
      where: { id, status: 'PROCESSING', claimToken },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        progressStage: null,
        progressPercent: null,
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
    const rows = await db.resumeParseRun.updateManyAndReturn({
      where: { status: 'PROCESSING', ...staleWhere(cutoff) },
      data: {
        status: 'PENDING',
        claimToken: null,
        heartbeatAt: null,
        startedAt: null,
        completedAt: null,
        progressStage: null,
        progressPercent: null,
      },
      select: { publicId: true },
    });
    return rows.map((row) => row.publicId);
  }

  async findPendingIds(
    take = 200,
    db: DbClient = this.prisma,
  ): Promise<string[]> {
    const rows = await db.resumeParseRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map((row) => row.publicId);
  }
}
