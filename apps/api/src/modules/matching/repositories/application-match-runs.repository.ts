import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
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

export interface PersistApplicationMatchRunOptions {
  makeCurrent?: boolean;
}

@Injectable()
export class ApplicationMatchRunsRepository {
  constructor(private readonly prisma: PrismaService) {}

  createPending(input: CreateApplicationMatchRunInput) {
    return this.prisma.applicationMatchRun.create({
      data: {
        applicationId: input.applicationId,
        resumeParseRunId: input.resumeParseRunId,
        jobVersionId: input.jobVersionId,
        pipelineVersionId: input.pipelineVersionId,
        status: 'PENDING',
      },
    });
  }

  async markProcessing(
    id: bigint,
    startedAt: Date = new Date(),
  ): Promise<boolean> {
    const result = await this.prisma.applicationMatchRun.updateMany({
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

  async markFailed(
    id: bigint,
    errorCode: string,
    errorMessage: string,
    completedAt: Date = new Date(),
  ): Promise<boolean> {
    const result = await this.prisma.applicationMatchRun.updateMany({
      where: { id, status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status: 'FAILED', completedAt, errorCode, errorMessage },
    });
    return result.count === 1;
  }

  async persistSucceeded(
    id: bigint,
    applicationId: bigint,
    overallScore: number | null,
    components: PersistMatchScoreComponentInput[],
    skillResults: PersistMatchSkillResultInput[],
    options: PersistApplicationMatchRunOptions = {},
    completedAt: Date = new Date(),
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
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

      const completed = await tx.applicationMatchRun.updateMany({
        where: { id, applicationId, status: 'PROCESSING' },
        data: {
          status: 'SUCCEEDED',
          overallScore:
            overallScore == null ? null : new Prisma.Decimal(overallScore),
          completedAt,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (completed.count !== 1)
        throw new Error('Application match run could not be completed');

      if (options.makeCurrent !== false) {
        const updatedApplication = await tx.application.updateMany({
          where: { id: applicationId },
          data: { currentMatchRunId: id },
        });
        if (updatedApplication.count !== 1)
          throw new Error('Application current match run could not be updated');
      }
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
