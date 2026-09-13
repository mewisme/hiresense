import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class MatchingRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActivePipelineByCodeAndType(
    code: string,
    pipelineType: string,
    db: DbClient = this.prisma,
  ) {
    return db.aiPipelineVersion.findFirst({
      where: { code, pipelineType, isActive: true },
    });
  }

  findApplicationSource(applicationId: bigint, db: DbClient = this.prisma) {
    return db.application.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        publicId: true,
        jobVersionId: true,
        resumeVersionId: true,
        jobVersion: { select: { publicId: true } },
        resumeVersion: { select: { publicId: true } },
      },
    });
  }

  findJobVersionRequirements(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersion.findUnique({
      where: { id: jobVersionId },
      select: {
        id: true,
        publicId: true,
        jobId: true,
        job: { select: { publicId: true } },
        versionNo: true,
        versionStatus: true,
        experienceMinMonths: true,
        experienceMaxMonths: true,
        educationMinDegree: true,
        skills: {
          select: {
            id: true,
            publicId: true,
            jobVersionId: true,
            skillId: true,
            importance: true,
            isRequired: true,
            weight: true,
            minExperienceMonths: true,
            skill: {
              select: {
                id: true,
                publicId: true,
                name: true,
                normalizedName: true,
              },
            },
          },
          orderBy: [
            { isRequired: 'desc' },
            { importance: 'desc' },
            { skillId: 'asc' },
          ],
        },
      },
    });
  }
}
