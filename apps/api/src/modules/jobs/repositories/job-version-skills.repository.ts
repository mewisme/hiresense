import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import {
  HARD_JOB_VERSION_SKILL_WHERE,
  SOFT_SKILL_CATEGORY_CODE,
} from '../../skills/skill-kind';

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
      where: { jobVersionId, ...HARD_JOB_VERSION_SKILL_WHERE },
      include: { skill: true },
      orderBy: [{ isRequired: 'desc' }, { importance: 'desc' }],
    });
  }

  /**
   * Resolves submitted skill public IDs to active canonical skills. A retired
   * variant resolves to its canonical row; the result keeps the submitted
   * public ID so callers can map their input. `isSoft` marks soft skills,
   * which do not belong in a job's skill requirements.
   */
  async findActiveByPublicIds(
    publicIds: string[],
    db: DbClient = this.prisma,
  ): Promise<{ id: bigint; publicId: string; isSoft: boolean }[]> {
    const rows = await db.skill.findMany({
      where: { publicId: { in: publicIds } },
      select: {
        id: true,
        publicId: true,
        isActive: true,
        category: { select: { code: true } },
        canonical: {
          select: {
            id: true,
            isActive: true,
            category: { select: { code: true } },
          },
        },
      },
    });
    return rows.flatMap((row) => {
      const target = row.canonical ?? row;
      return target.isActive
        ? [
            {
              publicId: row.publicId,
              id: target.id,
              isSoft: target.category?.code === SOFT_SKILL_CATEGORY_CODE,
            },
          ]
        : [];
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
