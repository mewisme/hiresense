import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import {
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_PIPELINE_TYPE,
} from '../constants/matching.constants';
import { ApplicationMatchRunsRepository } from '../repositories/application-match-runs.repository';
import { MatchingRepository } from '../repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { ApplicationSemanticSkillMatchingService } from './application-semantic-skill-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';

export const HYBRID_OVERALL_MATCH_FORMULA_VERSION =
  'hybrid-weighted-components-v2';

@Injectable()
export class ApplicationHybridMatchingService {
  constructor(
    private readonly matchingRepository: MatchingRepository,
    private readonly applicationMatchRunsRepository: ApplicationMatchRunsRepository,
    private readonly applicationBaselineMatchingService: ApplicationBaselineMatchingService,
    private readonly applicationSemanticSkillMatchingService: ApplicationSemanticSkillMatchingService,
    private readonly overallMatchingService: BaselineOverallMatchingService,
  ) {}

  async preview(applicationId: bigint) {
    const [baseline, pipeline] = await Promise.all([
      this.applicationBaselineMatchingService.preview(applicationId),
      this.matchingRepository.findActivePipelineByCodeAndType(
        MATCHING_HYBRID_PIPELINE_CODE,
        MATCHING_PIPELINE_TYPE,
      ),
    ]);
    if (!pipeline)
      throw new InternalServerErrorException(
        'Active hybrid matching pipeline is not configured',
      );
    const semantic = await this.loadSemantic(applicationId);
    if (semantic.result) this.assertSameSources(baseline, semantic.result);
    return this.calculate(
      baseline,
      semantic.result,
      pipeline,
      semantic.unavailable,
    );
  }

  async run(applicationId: bigint) {
    const [baseline, pipeline] = await Promise.all([
      this.applicationBaselineMatchingService.preview(applicationId),
      this.matchingRepository.findActivePipelineByCodeAndType(
        MATCHING_HYBRID_PIPELINE_CODE,
        MATCHING_PIPELINE_TYPE,
      ),
    ]);
    if (!pipeline)
      throw new InternalServerErrorException(
        'Active hybrid matching pipeline is not configured',
      );
    const run = await this.applicationMatchRunsRepository.createPending({
      applicationId: baseline.applicationId,
      resumeParseRunId: baseline.resumeParseRunId,
      jobVersionId: baseline.jobVersionId,
      pipelineVersionId: pipeline.id,
    });
    if (!(await this.applicationMatchRunsRepository.markProcessing(run.id)))
      throw new InternalServerErrorException(
        'Hybrid match run could not be started',
      );

    try {
      const semantic = await this.loadSemantic(applicationId);
      if (semantic.result) this.assertSameSources(baseline, semantic.result);
      const result = this.calculate(
        baseline,
        semantic.result,
        pipeline,
        semantic.unavailable,
      );
      if (result.overall.score == null)
        throw new Error('Hybrid application match score is unavailable');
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
      await this.applicationMatchRunsRepository.persistSucceeded(
        run.id,
        baseline.applicationId,
        result.overall.score,
        result.components,
        skillResults,
      );
    } catch (error) {
      await this.applicationMatchRunsRepository.markFailed(
        run.id,
        'HYBRID_MATCHING_FAILED',
        error instanceof Error
          ? error.message
          : 'Unknown hybrid matching error',
      );
      throw error;
    }

    const persisted =
      await this.applicationMatchRunsRepository.findByIdWithResult(run.id);
    if (!persisted)
      throw new InternalServerErrorException(
        'Hybrid match run result could not be loaded',
      );
    return persisted;
  }

  private calculate(
    baseline: Awaited<
      ReturnType<ApplicationBaselineMatchingService['preview']>
    >,
    semantic: Awaited<
      ReturnType<ApplicationSemanticSkillMatchingService['preview']>
    > | null,
    pipeline: NonNullable<
      Awaited<ReturnType<MatchingRepository['findActivePipelineByCodeAndType']>>
    >,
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
    const overall = this.overallMatchingService.score(
      pipeline.config,
      [
        {
          code: 'SKILL_EXACT',
          score: baseline.skillScore.score,
          status: 'SCORED',
        },
        {
          code: 'SKILL_SEMANTIC',
          score: semantic?.semanticScore ?? null,
          status: semanticStatus,
        },
        {
          code: 'EXPERIENCE',
          score: baseline.experienceScore.score,
          status: baseline.experienceScore.status,
        },
        {
          code: 'EDUCATION',
          score: baseline.educationScore.score,
          status: baseline.educationScore.status,
        },
      ],
      HYBRID_OVERALL_MATCH_FORMULA_VERSION,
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
                }
              : {
                  formulaVersion: baseline.educationScore.formulaVersion,
                  status: baseline.educationScore.status,
                  requiredMinDegree: baseline.educationScore.requiredMinDegree,
                  highestDegree: baseline.educationScore.highestDegree,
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

  private async loadSemantic(applicationId: bigint) {
    try {
      return {
        result:
          await this.applicationSemanticSkillMatchingService.preview(
            applicationId,
          ),
        unavailable: null,
      };
    } catch (error) {
      if (
        error instanceof AiClientError &&
        (error.code === 'AI_UNAVAILABLE' || error.code === 'AI_TIMEOUT')
      )
        return {
          result: null,
          unavailable: { code: error.code, message: error.message },
        };
      throw error;
    }
  }

  private assertSameSources(
    baseline: Awaited<
      ReturnType<ApplicationBaselineMatchingService['preview']>
    >,
    semantic: Awaited<
      ReturnType<ApplicationSemanticSkillMatchingService['preview']>
    >,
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
