import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobIntelligenceRunInput {
  jobVersionId: string;
  pipelineVersionId: string;
  requestedByUserId: string;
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

  findByIdWithPipeline(id: string, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.findUnique({
      where: { id },
      include: { pipelineVersion: true },
    });
  }

  findLatestByJobVersionId(jobVersionId: string, db: DbClient = this.prisma) {
    return db.jobIntelligenceRun.findFirst({
      where: { jobVersionId },
      include: { pipelineVersion: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  findLatestByJobVersionAndPipeline(
    jobVersionId: string,
    pipelineVersionId: string,
    db: DbClient = this.prisma,
  ) {
    return db.jobIntelligenceRun.findFirst({
      where: { jobVersionId, pipelineVersionId },
      include: { pipelineVersion: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async markProcessing(
    id: string,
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
    id: string,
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
    id: string,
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
}
