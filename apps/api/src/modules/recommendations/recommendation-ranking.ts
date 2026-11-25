import type {
  RecommendationAxisJudgment,
  RecommendationPairAssessmentResponse,
  RecommendationRelevance,
} from '@hiresense/types';

export const RECOMMENDATION_POLICY_VERSION = 'grounded-recommendations-v1';
export const RECOMMENDATION_PROMPT_VERSION = 'recommendation-pair-v8';
export const RECOMMENDATION_SCHEMA_VERSION = '1';
export const RECOMMENDATION_PROCESSING_ENGINE = 'backend-ts-v1';
/** Written into every new run's sourceManifest; absence means the run predates backend generation. */
export const RECOMMENDATION_GENERATION_MARKER = {
  processingEngine: RECOMMENDATION_PROCESSING_ENGINE,
  promptVersion: RECOMMENDATION_PROMPT_VERSION,
  schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
} as const;

function grounded(axis: RecommendationAxisJudgment): boolean {
  return (
    axis.citations.some((c) => c.source === 'RESUME' && c.quote.length > 0) &&
    axis.citations.some((c) => c.source === 'JOB' && c.quote.length > 0)
  );
}

/** Call only after request-bound citation validation. Missing support is never positive fit. */
export function classifyRecommendation(
  assessment: RecommendationPairAssessmentResponse,
): RecommendationRelevance {
  const { role, responsibilities } = assessment;
  if (
    [role, responsibilities].some(
      (axis) => axis.status === 'UNRELATED' && grounded(axis),
    )
  ) {
    return 'LOW_RELEVANCE';
  }
  if (![role, responsibilities].every(grounded)) return 'INSUFFICIENT_EVIDENCE';
  if (role.status === 'DIRECT' && responsibilities.status === 'DIRECT')
    return 'DIRECT_RELEVANCE';
  if (
    [role, responsibilities].every((axis) =>
      ['DIRECT', 'TRANSFERABLE'].includes(axis.status),
    )
  ) {
    return 'ADJACENT_RELEVANCE';
  }
  return 'INSUFFICIENT_EVIDENCE';
}

export interface RankedRecommendation {
  jobVersionId: bigint;
  publishedAt: number;
  retrievalSimilarity: number;
  assessment: RecommendationPairAssessmentResponse;
  relevance: RecommendationRelevance;
  relevanceBand: number;
  responsibilityRank: number;
  roleRank: number;
  domainRank: number;
  contradictedRequiredCount: number;
}

export function rankAssessedRecommendation(input: {
  jobVersionId: bigint;
  publishedAt: number;
  retrievalSimilarity: number;
  assessment: RecommendationPairAssessmentResponse;
  requiredRequirementIds: ReadonlySet<string>;
}): RankedRecommendation {
  const relevance = classifyRecommendation(input.assessment);
  const axisRank = (axis: RecommendationAxisJudgment) =>
    !grounded(axis)
      ? 0
      : axis.status === 'DIRECT'
        ? 2
        : axis.status === 'TRANSFERABLE'
          ? 1
          : 0;
  return {
    jobVersionId: input.jobVersionId,
    publishedAt: input.publishedAt,
    retrievalSimilarity: input.retrievalSimilarity,
    assessment: input.assessment,
    relevance,
    relevanceBand:
      relevance === 'DIRECT_RELEVANCE'
        ? 2
        : relevance === 'ADJACENT_RELEVANCE'
          ? 1
          : 0,
    responsibilityRank: axisRank(input.assessment.responsibilities),
    roleRank: axisRank(input.assessment.role),
    domainRank: axisRank(input.assessment.domain),
    contradictedRequiredCount: input.assessment.requirements.filter(
      (requirement) =>
        requirement.status === 'CONTRADICTED' &&
        input.requiredRequirementIds.has(requirement.requirementId),
    ).length,
  };
}

/** One fixed lexicographic key; qualifications cannot compensate for occupational mismatch. */
export function compareAssessedRecommendations(
  left: RankedRecommendation,
  right: RankedRecommendation,
): number {
  return (
    right.relevanceBand - left.relevanceBand ||
    right.responsibilityRank - left.responsibilityRank ||
    right.roleRank - left.roleRank ||
    right.domainRank - left.domainRank ||
    left.contradictedRequiredCount - right.contradictedRequiredCount ||
    right.retrievalSimilarity - left.retrievalSimilarity ||
    right.publishedAt - left.publishedAt ||
    (left.jobVersionId < right.jobVersionId
      ? -1
      : left.jobVersionId > right.jobVersionId
        ? 1
        : 0)
  );
}
