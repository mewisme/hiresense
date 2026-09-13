import type { ResumeIntelligenceSkill } from '@hiresense/types';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { SkillDictionaryService } from '../skills/skill-dictionary.service';

interface CanonicalSkill {
  id: bigint;
  publicId: string;
  name: string;
  normalizedName: string;
}

@Injectable()
export class ResumeSkillExtractionService {
  constructor(
    private readonly skillDictionaryService: SkillDictionaryService,
  ) {}

  async prepareDictionary(pipelineConfig: unknown) {
    return this.skillDictionaryService.prepare(pipelineConfig);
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
