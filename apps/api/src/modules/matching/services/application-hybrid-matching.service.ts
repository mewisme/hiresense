import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import type {
  ApplicationMatchingInputs,
  HybridApplicationMatchingInputs,
  CalculatedApplicationMatch,
} from '../types/application-matching-execution.type';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { ApplicationSemanticSkillMatchingService } from './application-semantic-skill-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';
import type { ApplicationBaselineCalculation } from './application-baseline-matching.service';
import type { ApplicationSemanticCalculation } from './application-semantic-skill-matching.service';
import type { BaselineOverallMatchScore } from './baseline-overall-matching.service';
import type { PersistMatchScoreComponentInput } from '../repositories/application-match-runs.repository';
import type { EmbeddingProfileIdentity } from '@hiresense/types';

export interface ApplicationHybridCalculation {
  overall: BaselineOverallMatchScore;
  components: PersistMatchScoreComponentInput[];
  sourceIdentity: {
    applicationId: string;
    jobVersionId: string;
    resumeVersionId: string;
    resumeParseRunId: string;
    baselinePipeline: { id: string; code: string };
    semanticPipeline: { id: string | null; code: string | null };
    semanticProfile: EmbeddingProfileIdentity | null;
    semanticUnavailable: { code: string; message: string } | null;
  };
  persistence: CalculatedApplicationMatch;
}

/** Current formula: components without a requirement are excluded (N/A). */
export const HYBRID_OVERALL_MATCH_FORMULA_VERSION =
  'hybrid-weighted-components-v3';
/**
 * Legacy formula kept readable/recomputable: NOT_REQUIRED components and
 * requirement-less exact skills contribute a baseline score of 100.
 */
export const LEGACY_HYBRID_OVERALL_MATCH_FORMULA_VERSION =
  'hybrid-weighted-components-v2';

function readHybridFormulaVersion(config: unknown): string {
  const value =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>).formulaVersion
      : undefined;
  if (
    value === HYBRID_OVERALL_MATCH_FORMULA_VERSION ||
    value === LEGACY_HYBRID_OVERALL_MATCH_FORMULA_VERSION
  )
    return value;
  throw new InternalServerErrorException(
    'Hybrid matching pipeline has an unsupported formula version',
  );
}

@Injectable()
export class ApplicationHybridMatchingService {
  constructor(
    private readonly applicationBaselineMatchingService: ApplicationBaselineMatchingService,
    private readonly applicationSemanticSkillMatchingService: ApplicationSemanticSkillMatchingService,
    private readonly overallMatchingService: BaselineOverallMatchingService,
  ) {}

  async calculate(
    inputs: HybridApplicationMatchingInputs,
    signal?: AbortSignal,
  ): Promise<ApplicationHybridCalculation> {
    const baseline = this.applicationBaselineMatchingService.calculate({
      ...inputs,
      pipeline: inputs.baselinePipeline,
    });
    const semantic = await this.loadSemantic(
      { ...inputs, pipeline: inputs.semanticPipeline },
      signal,
    );
    if (semantic.result) this.assertSameSources(baseline, semantic.result);
    const result = this.combine(
      baseline,
      semantic.result,
      inputs.pipeline,
      semantic.unavailable,
    );
    const skillResults = semantic.result
      ? semantic.result.results.map(
          ({
            jobVersionSkillId,
            resumeSkillId,
            status,
            similarityScore,
            evidenceText,
          }) => ({
            jobVersionSkillId,
            resumeSkillId,
            status,
            similarityScore,
            evidenceText,
          }),
        )
      : baseline.skillResults.persistence;
    return {
      ...result,
      persistence: {
        overallScore: result.overall.score,
        components: result.components,
        skillResults,
      } satisfies CalculatedApplicationMatch,
    };
  }

  private combine(
    baseline: ApplicationBaselineCalculation,
    semantic: ApplicationSemanticCalculation | null,
    pipeline: HybridApplicationMatchingInputs['pipeline'],
    semanticUnavailable: { code: string; message: string } | null = null,
  ) {
    const semanticEvaluated = (semantic?.results ?? []).filter(
      (item) => item.signal === 'SEMANTIC',
    );
    const semanticStatus = semanticUnavailable
      ? 'UNAVAILABLE'
      : semanticEvaluated.length === 0
        ? 'NOT_APPLICABLE'
        : semantic?.semanticScore == null
          ? 'UNKNOWN'
          : 'SCORED';
    const formulaVersion = readHybridFormulaVersion(pipeline.config);
    // v3+: a component nobody asked for must not lift (or sink) the overall.
    const excludeUnrequired =
      formulaVersion === HYBRID_OVERALL_MATCH_FORMULA_VERSION;
    const skillNotRequired =
      excludeUnrequired &&
      new Prisma.Decimal(baseline.skillScore.totalWeight).isZero();
    const experienceNotRequired =
      excludeUnrequired && baseline.experienceScore.status === 'NOT_REQUIRED';
    const educationNotRequired =
      excludeUnrequired && baseline.educationScore.status === 'NOT_REQUIRED';
    const overall = this.overallMatchingService.score(
      pipeline.config,
      [
        {
          code: 'SKILL_EXACT',
          score: skillNotRequired ? null : baseline.skillScore.score,
          status: skillNotRequired ? 'NOT_APPLICABLE' : 'SCORED',
        },
        {
          code: 'SKILL_SEMANTIC',
          score: semantic?.semanticScore ?? null,
          status: semanticStatus,
        },
        {
          code: 'EXPERIENCE',
          score: experienceNotRequired ? null : baseline.experienceScore.score,
          status: experienceNotRequired
            ? 'NOT_APPLICABLE'
            : baseline.experienceScore.status,
        },
        {
          code: 'EDUCATION',
          score: educationNotRequired ? null : baseline.educationScore.score,
          status: educationNotRequired
            ? 'NOT_APPLICABLE'
            : baseline.educationScore.status,
        },
      ],
      formulaVersion,
    );
    const sourceIdentity = {
      applicationId: baseline.publicIdentity.applicationId,
      jobVersionId: baseline.publicIdentity.jobVersionId,
      resumeVersionId: baseline.publicIdentity.resumeVersionId,
      resumeParseRunId: baseline.publicIdentity.resumeParseRunId,
      baselinePipeline: {
        id: baseline.publicIdentity.pipelineVersionId,
        code: baseline.pipelineCode,
      },
      semanticPipeline: {
        id: semantic?.publicIdentity.pipelineVersionId ?? null,
        code: semantic?.pipelineCode ?? null,
      },
      semanticProfile: semantic?.profile ? { ...semantic.profile } : null,
      semanticUnavailable,
    };
    const components = overall.components.map((component) => {
      const details =
        component.code === 'SKILL_EXACT'
          ? {
              formulaVersion: baseline.skillScore.formulaVersion,
              matchedWeight: baseline.skillScore.matchedWeight,
              totalWeight: baseline.skillScore.totalWeight,
              ...(skillNotRequired ? { notRequired: true } : {}),
            }
          : component.code === 'SKILL_SEMANTIC'
            ? {
                formulaVersion: 'skill-semantic-cosine-v1',
                matchedThreshold: semantic?.thresholds.matchedThreshold ?? null,
                partialThreshold: semantic?.thresholds.partialThreshold ?? null,
                evaluatedCount: semanticEvaluated.length,
                matchedCount: semanticEvaluated.filter(
                  (item) => item.status === 'MATCHED',
                ).length,
                partialCount: semanticEvaluated.filter(
                  (item) => item.status === 'PARTIAL',
                ).length,
                unknownCount: semanticEvaluated.filter(
                  (item) => item.status === 'UNKNOWN',
                ).length,
                attribution: semanticEvaluated.map((item) => ({
                  jobVersionSkillId: item.jobVersionSkillId.toString(),
                  status: item.status,
                  requirementInputHash: item.requirementInputHash,
                  evidenceInputHash: item.evidenceInputHash,
                })),
                unavailable: semanticUnavailable,
              }
            : component.code === 'EXPERIENCE'
              ? {
                  formulaVersion: baseline.experienceScore.formulaVersion,
                  status: baseline.experienceScore.status,
                  requiredMinMonths: baseline.experienceScore.requiredMinMonths,
                  preferredMaxMonths:
                    baseline.experienceScore.preferredMaxMonths,
                  knownExperienceMonths:
                    baseline.experienceScore.knownExperienceMonths,
                  experienceMonthsSource:
                    baseline.experienceScore.experienceMonthsSource,
                  ...(experienceNotRequired ? { notRequired: true } : {}),
                }
              : {
                  formulaVersion: baseline.educationScore.formulaVersion,
                  status: baseline.educationScore.status,
                  requiredMinDegree: baseline.educationScore.requiredMinDegree,
                  highestDegree: baseline.educationScore.highestDegree,
                  ...(educationNotRequired ? { notRequired: true } : {}),
                };
      return {
        componentCode: component.code,
        rawScore: component.score,
        weight: component.effectiveWeight,
        weightedScore: component.weightedScore,
        details: {
          ...details,
          status: component.status,
          configuredWeight: component.configuredWeight,
          effectiveWeight: component.effectiveWeight,
          overallFormulaVersion: overall.formulaVersion,
          sourceIdentity,
        } as Prisma.InputJsonValue,
      };
    });
    return { overall, components, sourceIdentity };
  }

  private async loadSemantic(
    inputs: ApplicationMatchingInputs,
    signal?: AbortSignal,
  ) {
    try {
      return {
        result: await this.applicationSemanticSkillMatchingService.calculate(
          inputs,
          signal,
        ),
        unavailable: null,
      };
    } catch (error) {
      if (
        error instanceof AiClientError &&
        error.code === 'EMBEDDINGS_DISABLED'
      )
        return {
          result: null,
          unavailable: { code: error.code, message: error.message },
        };
      throw error;
    }
  }

  private assertSameSources(
    baseline: ApplicationBaselineCalculation,
    semantic: ApplicationSemanticCalculation,
  ) {
    if (
      baseline.applicationId !== semantic.applicationId ||
      baseline.jobVersionId !== semantic.jobVersionId ||
      baseline.resumeVersionId !== semantic.resumeVersionId ||
      baseline.resumeParseRunId !== semantic.resumeParseRunId
    )
      throw new InternalServerErrorException(
        'Hybrid matching inputs changed while the run was being calculated',
      );
  }
}
