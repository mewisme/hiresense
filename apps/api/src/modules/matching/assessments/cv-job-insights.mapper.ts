import type {
  CvJobInsight,
  CvJobInsightCitation,
  CvJobInsightCode,
  CvJobInsightsNotice,
  CvJobInsightsStatus,
  CvJobInsightsView,
  JobRequirementPriority,
  RecommendationAxisJudgment,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationRequirementStatus,
  RecruiterCvJobInsightsView,
  RecruiterCvJobRequirementInsight,
} from '@hiresense/types';

export type CvJobInsightsAudience = 'CANDIDATE' | 'RECRUITER';

export interface CvJobInsightsContent {
  strengths: CvJobInsight[];
  relatedStrengths: CvJobInsight[];
  clarifications: CvJobInsight[];
  coverage: 'COMPLETE' | 'LIMITED';
  notices: CvJobInsightsNotice[];
  requirements: RecruiterCvJobRequirementInsight[];
}

const CAPS = {
  CANDIDATE: { strengths: 3, related: 2, clarifications: 3 },
  RECRUITER: { strengths: 5, related: 3, clarifications: 5 },
} as const;

const PRIORITY_RANK: Record<JobRequirementPriority, number> = {
  REQUIRED: 0,
  PREFERRED: 1,
  UNSPECIFIED: 2,
};

const CLARIFICATION_CODE: Partial<
  Record<RecommendationRequirementStatus, CvJobInsightCode>
> = {
  CONTRADICTED: 'VERIFY_CONFLICT',
  PARTIAL: 'REQUIREMENT_PARTIAL',
  NOT_EVIDENCED: 'NOT_SHOWN',
  UNKNOWN: 'INSUFFICIENT_CONTEXT',
};
const CLARIFICATION_RANK: Record<RecommendationRequirementStatus, number> = {
  CONTRADICTED: 0,
  PARTIAL: 1,
  NOT_EVIDENCED: 2,
  UNKNOWN: 3,
  SUPPORTED: 4,
};

const AXES = ['role', 'responsibilities', 'domain'] as const;

/** Only validated quotes cross the boundary: never unit IDs, hashes or offsets. */
function publicCitations(
  citations: RecommendationAxisJudgment['citations'],
): CvJobInsightCitation[] {
  const seen = new Set<string>();
  const result: CvJobInsightCitation[] = [];
  for (const { source, quote } of citations) {
    const key = `${source}\u0000${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ source, quote });
  }
  return result;
}

/** Positive claims need a quote from both the CV and the JD. */
const hasBothSides = (citations: readonly CvJobInsightCitation[]) =>
  citations.some((entry) => entry.source === 'RESUME') &&
  citations.some((entry) => entry.source === 'JOB');

function dedupe(items: CvJobInsight[]): CvJobInsight[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const target =
      item.target.kind === 'REQUIREMENT'
        ? `R:${item.target.text}`
        : `A:${item.target.axis}`;
    const key = [
      item.code,
      target,
      ...item.citations.map((entry) => `${entry.source}:${entry.quote}`),
    ].join('\u0000');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isLimited(
  assessment: RecommendationPairAssessmentResponse,
  request: RecommendationPairAssessmentRequest,
): boolean {
  const context = assessment.context;
  const coverage = request.sourceCoverage;
  return (
    context.omittedResumeUnits > 0 ||
    context.omittedJobUnits > 0 ||
    context.omittedRequirements > 0 ||
    request.resumeEvidence.length < coverage.totalResumeUnits ||
    request.jobEvidence.length < coverage.totalJobUnits ||
    request.requirements.length < coverage.totalRequirements
  );
}

/**
 * Projects a validated judgment into audience-safe insights. No relevance
 * class, score, model identity or diagnostics are read here; a weak overall
 * pair still surfaces its individually supported facts.
 */
export function mapCvJobInsights(
  assessment: RecommendationPairAssessmentResponse,
  request: RecommendationPairAssessmentRequest,
  audience: CvJobInsightsAudience,
): CvJobInsightsContent {
  const caps = CAPS[audience];
  const requirementUnits = new Map(
    request.requirements.map((unit, index) => [unit.id, { unit, index }]),
  );
  const judged = assessment.requirements
    .flatMap((judgment) => {
      const entry = requirementUnits.get(judgment.requirementId);
      return entry ? [{ judgment, unit: entry.unit, index: entry.index }] : [];
    })
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.unit.priority] - PRIORITY_RANK[b.unit.priority] ||
        a.index - b.index,
    );

  const requirementTarget = (unit: {
    text: string;
    priority: JobRequirementPriority;
  }) => ({
    kind: 'REQUIREMENT' as const,
    text: unit.text,
    priority: unit.priority,
  });

  const strengths: CvJobInsight[] = [];
  const related: CvJobInsight[] = [];
  const clarifications: Array<{ insight: CvJobInsight; sort: number[] }> = [];

  for (const { judgment, unit, index } of judged) {
    const citations = publicCitations(judgment.citations);
    if (judgment.status === 'SUPPORTED' && hasBothSides(citations)) {
      strengths.push({
        code: 'REQUIREMENT_SUPPORTED',
        target: requirementTarget(unit),
        citations,
      });
    }
    if (judgment.status === 'PARTIAL' && hasBothSides(citations)) {
      related.push({
        code: 'REQUIREMENT_PARTIAL',
        target: requirementTarget(unit),
        citations,
      });
    }
    const code = CLARIFICATION_CODE[judgment.status];
    if (code) {
      clarifications.push({
        insight: { code, target: requirementTarget(unit), citations },
        sort: [
          unit.priority === 'REQUIRED' ? 0 : 1,
          CLARIFICATION_RANK[judgment.status],
          index,
        ],
      });
    }
  }

  const axisStrengths: CvJobInsight[] = [];
  const axisRelated: CvJobInsight[] = [];
  for (const axis of AXES) {
    const judgment = assessment[axis];
    const citations = publicCitations(judgment.citations);
    if (!hasBothSides(citations)) continue;
    if (judgment.status === 'DIRECT')
      axisStrengths.push({
        code: 'DIRECT_WORK',
        target: { kind: 'AXIS', axis },
        citations,
      });
    else if (judgment.status === 'TRANSFERABLE')
      axisRelated.push({
        code: 'TRANSFERABLE_WORK',
        target: { kind: 'AXIS', axis },
        citations,
      });
  }

  const limited = isLimited(assessment, request);
  const allStrengths = dedupe([...strengths, ...axisStrengths]);
  const allRelated = dedupe([...related, ...axisRelated]);
  const notices: CvJobInsightsNotice[] = ['REFERENCE_ONLY'];
  if (limited) notices.push('SOURCE_LIMITED');
  if (allStrengths.length === 0 && allRelated.length === 0)
    notices.push('NO_SUPPORTED_STRENGTHS');

  return {
    strengths: allStrengths.slice(0, caps.strengths),
    relatedStrengths: allRelated.slice(0, caps.related),
    clarifications: dedupe(
      clarifications
        .sort((a, b) => {
          for (let i = 0; i < a.sort.length; i += 1) {
            const delta = (a.sort[i] ?? 0) - (b.sort[i] ?? 0);
            if (delta !== 0) return delta;
          }
          return 0;
        })
        .map((entry) => entry.insight),
    ).slice(0, caps.clarifications),
    coverage: limited ? 'LIMITED' : 'COMPLETE',
    notices,
    requirements:
      audience === 'RECRUITER'
        ? judged.map(({ judgment, unit }) => ({
            text: unit.text,
            priority: unit.priority,
            status: judgment.status,
            citations: publicCitations(judgment.citations),
          }))
        : [],
  };
}

export interface CvJobInsightsViewInput {
  status: CvJobInsightsStatus;
  jobVersionId: string;
  resumeVersionId: string;
  runPublicId?: string | null;
  completedAt?: Date | null;
  content?: CvJobInsightsContent | null;
  canRetry?: boolean;
}

/** Candidate-safe view. Non-success states carry no insight content. */
export function toCvJobInsightsView(
  input: CvJobInsightsViewInput,
): CvJobInsightsView {
  const content = input.status === 'SUCCEEDED' ? input.content : null;
  return {
    id: input.runPublicId ?? null,
    jobVersionId: input.jobVersionId,
    resumeVersionId: input.resumeVersionId,
    completedAt: input.completedAt?.toISOString() ?? null,
    status: input.status,
    strengths: content?.strengths ?? [],
    relatedStrengths: content?.relatedStrengths ?? [],
    clarifications: content?.clarifications ?? [],
    coverage: content?.coverage ?? 'COMPLETE',
    notices: content?.notices ?? ['REFERENCE_ONLY'],
    canRetry: input.canRetry ?? false,
  };
}

export function toRecruiterCvJobInsightsView(
  input: CvJobInsightsViewInput & { canRequest: boolean },
): RecruiterCvJobInsightsView {
  const content = input.status === 'SUCCEEDED' ? input.content : null;
  return {
    ...toCvJobInsightsView(input),
    requirements: content?.requirements ?? [],
    canRequest: input.canRequest,
  };
}
