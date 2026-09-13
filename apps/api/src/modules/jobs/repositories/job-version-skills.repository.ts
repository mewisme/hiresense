import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobVersionSkillInput {
  jobVersionId: bigint;
  skillId: bigint;
  importance: number;
  isRequired: boolean;
  weight: Prisma.Decimal;
  minExperienceMonths?: number | null;
}

@Injectable()
export class JobVersionSkillsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByJobVersionId(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersionSkill.findMany({
      where: { jobVersionId },
      include: { skill: true },
      orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
    });
  }

  findActiveByPublicIds(publicIds: string[], db: DbClient = this.prisma) {
    return db.skill.findMany({
      where: { publicId: { in: publicIds }, isActive: true },
      select: { id: true, publicId: true },
    });
  }

  createMany(inputs: CreateJobVersionSkillInput[], db: DbClient = this.prisma) {
    if (inputs.length === 0) return Promise.resolve({ count: 0 });

    return db.jobVersionSkill.createMany({
      data: inputs.map((input) => ({
        jobVersionId: input.jobVersionId,
        skillId: input.skillId,
        importance: input.importance,
        isRequired: input.isRequired,
        weight: input.weight,
        minExperienceMonths: input.minExperienceMonths ?? null,
      })),
    });
  }

  deleteByJobVersionId(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersionSkill.deleteMany({ where: { jobVersionId } });
  }
}
