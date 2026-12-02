import type {
  AiRequestMetadata,
  ResumeIntelligenceSkill,
  ResumeIntelligenceSkillDictionaryItem,
} from '@hiresense/types';
import { Injectable, Logger } from '@nestjs/common';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import {
  SystemOneClient,
  type SystemOneNoulQuestion,
} from '../../../infrastructure/ai/system-one/system-one.client';

/** Bump whenever the question or the drop rule change (also in the parser pipeline config). */
export const SKILL_VERIFICATION_VERSION = 'skill-claim-v1';
export const WARNING_SKILL_CLAIM_DROPPED = 'SKILL_CLAIM_UNSUPPORTED_DROPPED';
export const WARNING_SKILL_VERIFICATION_UNAVAILABLE =
  'SKILL_VERIFICATION_UNAVAILABLE';

/** Characters of resume text kept on each side of the evidence quote. */
const CONTEXT_CHARS = 150;
const EVIDENCE_LOCATOR_CHARS = 40;

const CLAIM_QUESTION: SystemOneNoulQuestion = {
  type: 'noul',
  instructions:
    'Does the `excerpt` state that the candidate has used, worked with, or been trained in the skill named in `skill`? A bare mention that does not claim the candidate has the skill (a company name, a job title, a negation, or a requirement) does not count.',
  criteria: {
    true: 'The excerpt claims the candidate has this skill',
    false: 'The excerpt does not claim the candidate has this skill',
  },
};

export interface SkillVerificationResult {
  skills: ResumeIntelligenceSkill[];
  dropped: number;
  /** The verifier could not be reached: every skill is kept, unchecked. */
  unavailable: boolean;
}

function excerptFor(text: string, skill: ResumeIntelligenceSkill): string {
  const at = text.indexOf(skill.evidenceText.slice(0, EVIDENCE_LOCATOR_CHARS));
  if (at < 0) return skill.evidenceText;
  return text.slice(
    Math.max(0, at - CONTEXT_CHARS),
    Math.min(text.length, at + skill.evidenceText.length + CONTEXT_CHARS),
  );
}

/**
 * Independent check of recognized skills against their own source excerpt.
 * Grounding proves the quote is literal resume text; it cannot prove the text
 * claims the skill (e.g. "Terminology management" is not a Management skill).
 * Only a confident "does not claim it" drops a skill. The check enriches an
 * already grounded result, so an unreachable verifier keeps every skill.
 */
@Injectable()
export class ResumeSkillVerifier {
  private readonly logger = new Logger(ResumeSkillVerifier.name);

  constructor(private readonly systemOne: SystemOneClient) {}

  async verify(
    skills: ResumeIntelligenceSkill[],
    dictionary: readonly ResumeIntelligenceSkillDictionaryItem[],
    text: string,
    metadata?: AiRequestMetadata,
  ): Promise<SkillVerificationResult> {
    if (!this.systemOne.enabled || skills.length === 0)
      return { skills, dropped: 0, unavailable: false };
    const names = new Map(dictionary.map((item) => [item.id, item.name]));
    const rejectBelow = this.systemOne.settings.skillRejectProbability;
    let verdicts: boolean[];
    try {
      verdicts = await Promise.all(
        skills.map(async (skill) => {
          const name = names.get(skill.skillId);
          if (name === undefined) return true;
          const { answers } = await this.systemOne.ask(
            { skill: name, excerpt: excerptFor(text, skill) },
            { claim: CLAIM_QUESTION },
            { signal: metadata?.signal, requestId: metadata?.requestId },
          );
          const answer = answers.claim;
          return answer.type !== 'noul' || answer.noul >= rejectBelow;
        }),
      );
    } catch (error) {
      if (error instanceof AiClientError && error.code === 'AI_ABORTED')
        throw error;
      this.logger.warn(
        `Skill verification unavailable (${error instanceof AiClientError ? error.code : 'Error'})`,
      );
      return { skills, dropped: 0, unavailable: true };
    }
    const kept = skills.filter((_, index) => verdicts[index]);
    return {
      skills: kept,
      dropped: skills.length - kept.length,
      unavailable: false,
    };
  }
}
