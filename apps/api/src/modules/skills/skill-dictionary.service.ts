import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { SkillsRepository } from './repositories/skills.repository';
import { readSkillAliases } from './utils/skill-alias-config.util';

@Injectable()
export class SkillDictionaryService {
  constructor(private readonly skillsRepository: SkillsRepository) {}

  async prepare(pipelineConfig: unknown) {
    const dictionary = await this.skillsRepository.findActiveDictionary();
    const canonicalById = new Map(dictionary.map((skill) => [skill.id, skill]));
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

      return [{ skillId: target.id, alias: item.alias }];
    });

    return {
      skills: dictionary.map((skill) => ({
        id: skill.id,
        name: skill.name,
        normalizedName: skill.normalizedName,
      })),
      aliases,
      canonicalById,
    };
  }
}
