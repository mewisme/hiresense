import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

const SKILL_INCLUDE = {
  category: true,
  aliases: { select: { alias: true }, orderBy: { alias: 'asc' } },
} satisfies Prisma.SkillInclude;

export interface CreateSkillInput {
  categoryId?: bigint;
  name: string;
  normalizedName: string;
  description?: string;
  isActive?: boolean;
}

@Injectable()
export class SkillsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.skill.findUnique({
      where: { publicId },
      include: SKILL_INCLUDE,
    });
  }

  findByNormalizedName(normalizedName: string, db: DbClient = this.prisma) {
    return db.skill.findUnique({
      where: { normalizedName },
      include: SKILL_INCLUDE,
    });
  }

  findAllActive(db: DbClient = this.prisma) {
    return db.skill.findMany({
      where: { isActive: true },
      include: SKILL_INCLUDE,
      orderBy: { name: 'asc' },
    });
  }

  findActiveByCategoryPublicId(
    categoryPublicId: string,
    db: DbClient = this.prisma,
  ) {
    return db.skill.findMany({
      where: { category: { publicId: categoryPublicId }, isActive: true },
      include: SKILL_INCLUDE,
      orderBy: { name: 'asc' },
    });
  }

  findActiveDictionary(db: DbClient = this.prisma) {
    return db.skill.findMany({
      where: { isActive: true },
      select: {
        id: true,
        publicId: true,
        name: true,
        normalizedName: true,
        category: { select: { code: true } },
      },
      orderBy: { normalizedName: 'asc' },
    });
  }

  /** Alias strings of active canonical skills. */
  findActiveAliases(db: DbClient = this.prisma) {
    return db.skillAlias.findMany({
      where: { skill: { isActive: true, canonicalSkillId: null } },
      select: { alias: true, skill: { select: { publicId: true } } },
      orderBy: { normalizedAlias: 'asc' },
    });
  }

  /** Retired duplicate rows act as aliases of their active canonical skill. */
  findVariantNames(db: DbClient = this.prisma) {
    return db.skill.findMany({
      where: { canonicalSkillId: { not: null }, canonical: { isActive: true } },
      select: { name: true, canonical: { select: { publicId: true } } },
      orderBy: { normalizedName: 'asc' },
    });
  }

  findAliasByNormalized(normalizedAlias: string, db: DbClient = this.prisma) {
    return db.skillAlias.findUnique({
      where: { normalizedAlias },
      select: { id: true },
    });
  }

  /**
   * Maps any skill public ID (canonical or retired variant) to its canonical
   * skill. IDs that do not exist are absent from the result.
   */
  async resolveCanonicalByPublicIds(
    publicIds: readonly string[],
    db: DbClient = this.prisma,
  ): Promise<Map<string, { id: bigint; publicId: string; isActive: boolean }>> {
    const rows = await db.skill.findMany({
      where: { publicId: { in: [...publicIds] } },
      select: {
        id: true,
        publicId: true,
        isActive: true,
        canonical: { select: { id: true, publicId: true, isActive: true } },
      },
    });
    return new Map(rows.map((row) => [row.publicId, row.canonical ?? row]));
  }

  create(input: CreateSkillInput, db: DbClient = this.prisma) {
    return db.skill.create({
      data: {
        categoryId: input.categoryId,
        name: input.name,
        normalizedName: input.normalizedName,
        description: input.description,
        isActive: input.isActive ?? true,
      },
      include: SKILL_INCLUDE,
    });
  }
}
