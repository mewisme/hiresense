import { Injectable } from '@nestjs/common';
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
  constructor(private readonly prisma: PrismaService) {}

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
    const result = await db.jobIntelligenceRun.updateMany({
      where: { id, status: { in: ['PENDING', 'PROCESSING'] } },
      data: {
        status: 'FAILED',
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        completedAt: input.completedAt ?? new Date(),
      },
    });
    return result.count === 1;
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
  ): Promise<number> {
    const result = await db.jobIntelligenceRun.updateMany({
      where: {
        status: 'PROCESSING',
        OR: [
          { startedAt: { lte: cutoff } },
          { startedAt: null, createdAt: { lte: cutoff } },
        ],
      },
      data: { status: 'PENDING', startedAt: null, completedAt: null },
    });
    return result.count;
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
