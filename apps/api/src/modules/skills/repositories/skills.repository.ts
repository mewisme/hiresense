import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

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
      include: { category: true },
    });
  }

  findByNormalizedName(normalizedName: string, db: DbClient = this.prisma) {
    return db.skill.findUnique({
      where: { normalizedName },
      include: { category: true },
    });
  }

  findAllActive(db: DbClient = this.prisma) {
    return db.skill.findMany({
      where: { isActive: true },
      include: { category: true },
      orderBy: { name: 'asc' },
    });
  }

  findActiveByCategoryPublicId(
    categoryPublicId: string,
    db: DbClient = this.prisma,
  ) {
    return db.skill.findMany({
      where: { category: { publicId: categoryPublicId }, isActive: true },
      include: { category: true },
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
      },
      orderBy: { normalizedName: 'asc' },
    });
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
      include: { category: true },
    });
  }
}
