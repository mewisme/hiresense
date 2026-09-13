import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { SkillsRepository } from './repositories/skills.repository';
import { readSkillAliases } from './utils/skill-alias-config.util';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class SkillDictionaryService {
  constructor(private readonly skillsRepository: SkillsRepository) {}

  async prepare(pipelineConfig: unknown, db?: DbClient) {
    const dictionary = await this.skillsRepository.findActiveDictionary(db);
    const canonicalById = new Map(
      dictionary.map((skill) => [skill.publicId, skill]),
    );
    const canonicalByNormalizedName = new Map(
      dictionary.map((skill) => [skill.normalizedName, skill]),
    );
    const aliasConfig = readSkillAliases(pipelineConfig);

    const aliases = aliasConfig.flatMap((item) => {
      const target = canonicalByNormalizedName.get(item.targetNormalizedName);
      if (!target) return [];

      const collision = canonicalByNormalizedName.get(item.normalizedAlias);
      if (collision && collision.id !== target.id)
        throw new InternalServerErrorException(
          `Skill alias conflicts with canonical skill: ${item.alias}`,
        );

      return [{ skillId: target.publicId, alias: item.alias }];
    });

    return {
      skills: dictionary.map((skill) => ({
        id: skill.publicId,
        name: skill.name,
        normalizedName: skill.normalizedName,
      })),
      aliases,
      canonicalById,
    };
  }
}
