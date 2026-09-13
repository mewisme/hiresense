import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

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

@Injectable()
export class ResumeParseRunsRepository {
  constructor(private readonly prisma: PrismaService) {}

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

  findByIdWithResult(id: bigint, db: DbClient = this.prisma) {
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
      orderBy: { createdAt: 'desc' },
    });
  }

  async markProcessing(
    id: bigint,
    startedAt: Date = new Date(),
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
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
    input: CompleteResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'SUCCEEDED',
        rawText: input.rawText,
        detectedLanguage: input.detectedLanguage ?? null,
        completedAt: input.completedAt ?? new Date(),
        errorCode: null,
        errorMessage: null,
        ...(input.rawOutput !== undefined
          ? { rawOutput: input.rawOutput }
          : {}),
        ...(input.warnings !== undefined ? { warnings: input.warnings } : {}),
      },
    });
    return result.count === 1;
  }

  async markFailed(
    id: bigint,
    input: FailResumeParseRunInput,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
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
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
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

  async resetProcessingToPending(
    id: bigint,
    db: DbClient = this.prisma,
  ): Promise<boolean> {
    const result = await db.resumeParseRun.updateMany({
      where: { id, status: 'PROCESSING' },
      data: { status: 'PENDING', startedAt: null, completedAt: null },
    });
    return result.count === 1;
  }

  async resetStaleProcessingToPending(
    cutoff: Date,
    db: DbClient = this.prisma,
  ): Promise<number> {
    const result = await db.resumeParseRun.updateMany({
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
    const rows = await db.resumeParseRun.findMany({
      where: { status: 'PENDING' },
      select: { publicId: true },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map((row) => row.publicId);
  }
}
