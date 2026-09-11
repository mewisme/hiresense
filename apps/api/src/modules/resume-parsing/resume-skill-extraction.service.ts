import type { ResumeIntelligenceSkill } from '@hiresense/types';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { SkillsRepository } from '../skills/repositories/skills.repository';
import { readResumeSkillAliases } from './utils/resume-skill-alias.util';

interface CanonicalSkill {
  id: string;
  name: string;
  normalizedName: string;
}

@Injectable()
export class ResumeSkillExtractionService {
  constructor(private readonly skillsRepository: SkillsRepository) {}

  async prepareDictionary(pipelineConfig: unknown) {
    const dictionary = await this.skillsRepository.findActiveDictionary();
    const canonicalById = new Map(dictionary.map((skill) => [skill.id, skill]));
    const canonicalByNormalizedName = new Map(
      dictionary.map((skill) => [skill.normalizedName, skill]),
    );
    const aliasConfig = readResumeSkillAliases(pipelineConfig);

    const aliases = aliasConfig.flatMap((item) => {
      const target = canonicalByNormalizedName.get(item.targetNormalizedName);
      if (!target) return [];

      const canonicalCollision = canonicalByNormalizedName.get(
        item.normalizedAlias,
      );
      if (canonicalCollision && canonicalCollision.id !== target.id) {
        throw new InternalServerErrorException(
          `Skill alias conflicts with canonical skill: ${item.alias}`,
        );
      }

      return [
        {
          skillId: target.id,
          alias: item.alias,
        },
      ];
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

  resolveMatches(
    matches: ResumeIntelligenceSkill[],
    canonicalById: ReadonlyMap<string, CanonicalSkill>,
  ) {
    return matches.map((match) => {
      const skill = canonicalById.get(match.skillId);
      if (!skill)
        throw new InternalServerErrorException(
          `AI service returned unknown canonical skill: ${match.skillId}`,
        );

      return {
        skillId: skill.id,
        name: skill.name,
        normalizedName: skill.normalizedName,
        confidence: match.confidence,
        evidenceText: match.evidenceText,
        matchedText: match.matchedText,
      };
    });
  }
}
