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

  async markProcessing(
    id: bigint,
    startedAt: Date = new Date(),
    db: DbClient = this.prisma,
  ) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'PROCESSING',
        startedAt,
        completedAt: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    return result.count === 1;
  }

  async markSucceeded(
    id: bigint,
    input: CompleteJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'SUCCEEDED',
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

  async markFailed(
    id: bigint,
    input: FailJobIntelligenceRunInput,
    db: DbClient = this.prisma,
  ) {
    const execute = async (tx: Prisma.TransactionClient) => {
      const result = await tx.jobIntelligenceRun.updateMany({
        where: { id, status: { in: ['PENDING', 'PROCESSING'] } },
        data: {
          status: 'FAILED',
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
    input: { errorCode: string; errorMessage: string },
    db: DbClient = this.prisma,
  ) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'PENDING',
        startedAt: null,
        completedAt: null,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
      },
    });
    return result.count === 1;
  }

  async resetProcessingToPending(id: bigint, db: DbClient = this.prisma) {
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: 'PROCESSING' },
      data: { status: 'PENDING', startedAt: null, completedAt: null },
    });
    return result.count === 1;
  }

  async resetStaleProcessingToPending(
    cutoff: Date,
    db: DbClient = this.prisma,
  ): Promise<string[]> {
    const rows = await db.jobIntelligenceRun.updateManyAndReturn({
      where: {
        status: 'PROCESSING',
        OR: [
          { startedAt: { lte: cutoff } },
          { startedAt: null, createdAt: { lte: cutoff } },
        ],
      },
      data: { status: 'PENDING', startedAt: null, completedAt: null },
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
