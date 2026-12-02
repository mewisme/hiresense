import type {
  AiRequestMetadata,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import {
  SystemOneClient,
  type SystemOneChoiceQuestion,
} from '../../infrastructure/ai/system-one/system-one.client';

/** Bump whenever the question, its criteria or the downgrade rule change. */
export const REQUIREMENT_VERIFICATION_VERSION = 'requirement-support-v1';
export const WARNING_CITATION_UNSUPPORTED =
  'RECOMMENDATION_CITATION_UNSUPPORTED';

const CITED_STATUSES = ['SUPPORTED', 'PARTIAL', 'CONTRADICTED'];

const SUPPORT_QUESTION: SystemOneChoiceQuestion = {
  type: 'choice',
  instructions:
    'Does the `resume_evidence` support the job requirement in `requirement`?',
  criteria: {
    SUPPORTED:
      'The resume evidence explicitly states the specific fact the requirement asks for',
    PARTIAL:
      'The resume evidence explicitly supports only a specific part of the requirement',
    CONTRADICTED:
      'The resume evidence states a fact that conflicts with the requirement',
    NOT_EVIDENCED:
      'The resume evidence does not state the specific fact the requirement asks for',
  },
};

/**
 * Second, semantic check of the LLM's requirement judgments. The source-quote
 * validator proves a citation is literal text; it cannot prove the text backs
 * the judgment. System One reads the cited resume unit against the requirement
 * and may only move a judgment toward NOT_EVIDENCED (the status the prompt
 * demands when no specific supporting fact exists); it never upgrades one.
 */
@Injectable()
export class RecommendationRequirementVerifier {
  constructor(private readonly systemOne: SystemOneClient) {}

  /** Part of the assessment identity; null when verification is off. */
  get identity(): string | null {
    if (!this.systemOne.enabled) return null;
    const { model, requirementUnsupportedConfidence } = this.systemOne.settings;
    return `${REQUIREMENT_VERIFICATION_VERSION}:${model}:${requirementUnsupportedConfidence}`;
  }

  async verify(
    assessment: RecommendationPairAssessmentResponse,
    request: RecommendationPairAssessmentRequest,
    metadata?: AiRequestMetadata,
  ): Promise<RecommendationPairAssessmentResponse> {
    if (!this.systemOne.enabled) return assessment;
    const threshold = this.systemOne.settings.requirementUnsupportedConfidence;
    const resumeUnits = new Map(
      request.resumeEvidence.map((unit) => [unit.id, unit.text]),
    );
    const requirementTexts = new Map(
      request.requirements.map((unit) => [unit.id, unit.text]),
    );
    const verdicts = await Promise.all(
      assessment.requirements.map(async (judgment) => {
        if (!CITED_STATUSES.includes(judgment.status)) return false;
        const cited = judgment.citations.find(
          (citation) => citation.source === 'RESUME',
        );
        const evidence = cited ? resumeUnits.get(cited.unitId) : undefined;
        const requirement = requirementTexts.get(judgment.requirementId);
        if (evidence === undefined || requirement === undefined) return false;
        const { answers } = await this.systemOne.ask(
          { requirement, resume_evidence: evidence },
          { support: SUPPORT_QUESTION },
          { signal: metadata?.signal, requestId: metadata?.requestId },
        );
        const answer = answers.support;
        return (
          answer.type === 'choice' &&
          answer.choice === 'NOT_EVIDENCED' &&
          answer.confidence >= threshold
        );
      }),
    );
    const unsupported = verdicts.filter(Boolean).length;
    if (unsupported === 0) return assessment;
    return {
      ...assessment,
      requirements: assessment.requirements.map((judgment, index) =>
        verdicts[index]
          ? { ...judgment, status: 'NOT_EVIDENCED', citations: [] }
          : judgment,
      ),
      warnings: [
        ...assessment.warnings,
        `${WARNING_CITATION_UNSUPPORTED}:${unsupported}`,
      ],
    };
  }
}
