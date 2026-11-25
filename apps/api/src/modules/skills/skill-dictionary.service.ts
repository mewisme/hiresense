import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { SkillsRepository } from './repositories/skills.repository';
import { SOFT_SKILL_CATEGORY_CODE } from './skill-kind';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class SkillDictionaryService {
  constructor(private readonly skillsRepository: SkillsRepository) {}

  /**
   * Active canonical skills plus every alternative spelling that resolves to
   * one: explicit aliases and retired duplicate rows. A string is never both a
   * canonical name and an alias (enforced by the database).
   */
  async prepare(db?: DbClient) {
    const [dictionary, aliasRows, variantRows] = await Promise.all([
      this.skillsRepository.findActiveDictionary(db),
      this.skillsRepository.findActiveAliases(db),
      this.skillsRepository.findVariantNames(db),
    ]);
    const canonicalById = new Map(
      dictionary.map((skill) => [skill.publicId, skill]),
    );

    const aliases = [
      ...aliasRows.map((row) => ({
        skillId: row.skill.publicId,
        alias: row.alias,
      })),
      ...variantRows.map((row) => ({
        skillId: row.canonical!.publicId,
        alias: row.name,
      })),
    ].sort(
      (a, b) =>
        a.skillId.localeCompare(b.skillId) || a.alias.localeCompare(b.alias),
    );

    return {
      skills: dictionary.map((skill) => ({
        id: skill.publicId,
        name: skill.name,
        normalizedName: skill.normalizedName,
        ...(skill.category?.code === SOFT_SKILL_CATEGORY_CODE
          ? { isSoft: true }
          : {}),
      })),
      aliases,
      canonicalById,
    };
  }
}
