import type {
  EmbeddingProfileIdentity,
  SemanticEvidence,
} from '@hiresense/types';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { EmbeddingPersistenceService } from '../../../infrastructure/embeddings/embedding-persistence.service';
import { sha256 } from '../../../infrastructure/embeddings/embedding.types';
import { ResumeParseRunsRepository } from '../../resume-parsing/repositories/resume-parse-runs.repository';
import { readResumeIntelligenceProductView } from '../../resume-parsing/utils/resume-intelligence-output.util';
import {
  MATCHING_PIPELINE_TYPE,
  MATCHING_SEMANTIC_PIPELINE_CODE,
} from '../constants/matching.constants';
import type { PersistMatchSkillResultInput } from '../repositories/application-match-runs.repository';
import { ApplicationMatchRunsRepository } from '../repositories/application-match-runs.repository';
import { MatchingRepository } from '../repositories/matching.repository';
import {
  BASELINE_SKILL_MATCH_FORMULA_VERSION,
  BaselineSkillMatchingService,
} from './baseline-skill-matching.service';
import {
  JobSkillRequirementsService,
  type JobSkillRequirement,
} from './job-skill-requirements.service';

export const SEMANTIC_SKILL_MATCH_FORMULA_VERSION = 'skill-semantic-cosine-v1';

interface SemanticPipelineConfig {
  matchedThreshold: number;
  partialThreshold: number;
  embeddingProfile: {
    provider: string;
    model: string;
    revision: string;
    outputDimension: number;
    normalized: boolean;
  };
}

interface SemanticSkillResult extends PersistMatchSkillResultInput {
  skillId: bigint;
  name: string;
  signal: 'EXACT' | 'SEMANTIC';
  normalizedScore: number | null;
  requirementInputHash: string | null;
  evidenceInputHash: string | null;
}

interface PersistedSemanticMatchResult {
  requirementId: bigint;
  requirementInputHash: string;
  status: 'MATCHED' | 'PARTIAL' | 'UNKNOWN' | 'MISSING';
  similarity: number | null;
  normalizedScore: number | null;
  evidence: {
    id: string;
    text: string;
    kind: SemanticEvidence['kind'];
    inputHash: string;
  } | null;
}

@Injectable()
export class ApplicationSemanticSkillMatchingService {
  constructor(
    private readonly matchingRepository: MatchingRepository,
    private readonly resumeParseRunsRepository: ResumeParseRunsRepository,
    private readonly jobSkillRequirementsService: JobSkillRequirementsService,
    private readonly applicationMatchRunsRepository: ApplicationMatchRunsRepository,
    private readonly baselineSkillMatchingService: BaselineSkillMatchingService,
    private readonly embeddingPersistence: EmbeddingPersistenceService,
  ) {}

  async preview(applicationId: bigint) {
    return this.calculate(await this.loadInputs(applicationId));
  }

  async run(applicationId: bigint) {
    const inputs = await this.loadInputs(applicationId);
    const run = await this.applicationMatchRunsRepository.createPending({
      applicationId: inputs.application.id,
      resumeParseRunId: inputs.parseRun.id,
      jobVersionId: inputs.application.jobVersionId,
      pipelineVersionId: inputs.pipeline.id,
    });
    if (!(await this.applicationMatchRunsRepository.markProcessing(run.id)))
      throw new InternalServerErrorException(
        'Semantic match run could not be started',
      );

    try {
      const result = await this.calculate(inputs);
      const components =
        result.semanticScore == null
          ? []
          : [
              {
                componentCode: 'SKILL_SEMANTIC',
                rawScore: result.semanticScore,
                weight: '1',
                weightedScore: result.semanticScore,
                details: {
                  formulaVersion: SEMANTIC_SKILL_MATCH_FORMULA_VERSION,
                  exactFormulaVersion: BASELINE_SKILL_MATCH_FORMULA_VERSION,
                  matchedThreshold: result.thresholds.matchedThreshold,
                  partialThreshold: result.thresholds.partialThreshold,
                  profile: result.profile ? { ...result.profile } : null,
                  exactMatchedCount: result.results.filter(
                    (item) => item.signal === 'EXACT',
                  ).length,
                  semanticEvaluatedCount: result.results.filter(
                    (item) =>
                      item.signal === 'SEMANTIC' &&
                      item.normalizedScore != null,
                  ).length,
                  unknownCount: result.results.filter(
                    (item) => item.status === 'UNKNOWN',
                  ).length,
                  attribution: result.results.map((item) => ({
                    jobVersionSkillId: item.jobVersionSkillId.toString(),
                    signal: item.signal,
                    status: item.status,
                    requirementInputHash: item.requirementInputHash,
                    evidenceInputHash: item.evidenceInputHash,
                  })),
                },
              },
            ];
      await this.applicationMatchRunsRepository.persistSucceeded(
        run.id,
        inputs.application.id,
        null,
        components,
        result.results.map(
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
        ),
        { makeCurrent: false },
      );
    } catch (error) {
      await this.applicationMatchRunsRepository.markFailed(
        run.id,
        'SEMANTIC_MATCHING_FAILED',
        error instanceof Error
          ? error.message
          : 'Unknown semantic matching error',
      );
      throw error;
    }

    const persisted =
      await this.applicationMatchRunsRepository.findByIdWithResult(run.id);
    if (!persisted)
      throw new InternalServerErrorException(
        'Semantic match run result could not be loaded',
      );
    return persisted;
  }

  private async loadInputs(applicationId: bigint) {
    const application =
      await this.matchingRepository.findApplicationSource(applicationId);
    if (!application) throw new NotFoundException('Application not found');
    const [requirements, parseRun, pipeline] = await Promise.all([
      this.jobSkillRequirementsService.getSnapshot(application.jobVersionId),
      this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
        application.resumeVersionId,
      ),
      this.matchingRepository.findActivePipelineByCodeAndType(
        MATCHING_SEMANTIC_PIPELINE_CODE,
        MATCHING_PIPELINE_TYPE,
      ),
    ]);
    if (!requirements)
      throw new NotFoundException('Application job version not found');
    if (!parseRun)
      throw new BadRequestException(
        'Application resume has no successful parse result',
      );
    if (!pipeline)
      throw new InternalServerErrorException(
        'Active semantic matching pipeline is not configured',
      );
    return {
      application,
      requirements,
      parseRun,
      pipeline,
      pipelineConfig: this.readPipelineConfig(pipeline.config),
    };
  }

  private async calculate({
    application,
    requirements,
    parseRun,
    pipeline,
    pipelineConfig,
  }: Awaited<
    ReturnType<ApplicationSemanticSkillMatchingService['loadInputs']>
  >) {
    const exact = this.baselineSkillMatchingService.score(
      requirements.skills,
      parseRun.skills.map((skill) => ({
        resumeSkillId: skill.id,
        skillId: skill.skillId,
        evidenceText: skill.evidenceText,
      })),
    );
    const requirementById = new Map(
      requirements.skills.map(
        (item) => [item.jobVersionSkillId, item] as const,
      ),
    );
    const resumeSkillByEvidenceId = new Map<
      string,
      (typeof parseRun.skills)[number]
    >(
      parseRun.skills.map((item) => [`resume-skill:${item.id}`, item] as const),
    );
    const missing = exact.results.filter((item) => item.status === 'MISSING');
    const evidence = this.buildEvidence(parseRun);
    const semantic =
      missing.length === 0
        ? null
        : await this.matchWithPersistedEmbeddings(
            application.jobVersionId,
            parseRun.id,
            missing.map((item) => ({
              id: item.jobVersionSkillId,
              text:
                requirementById.get(item.jobVersionSkillId)?.name ??
                item.skillId.toString(),
            })),
            evidence,
            pipelineConfig,
          );
    const semanticByRequirement = new Map(
      semantic?.results.map((item) => [item.requirementId, item] as const) ??
        [],
    );
    const results = exact.results.map((item): SemanticSkillResult => {
      const requirement = requirementById.get(item.jobVersionSkillId);
      if (!requirement)
        throw new Error(
          `Missing job skill requirement: ${item.jobVersionSkillId}`,
        );
      if (item.status === 'MATCHED') {
        return {
          jobVersionSkillId: item.jobVersionSkillId,
          skillId: item.skillId,
          name: requirement.name,
          resumeSkillId: item.resumeSkillId,
          status: 'MATCHED',
          signal: 'EXACT',
          similarityScore: null,
          normalizedScore: null,
          evidenceText: item.evidenceText,
          requirementInputHash: null,
          evidenceInputHash: null,
        };
      }
      const semanticResult = semanticByRequirement.get(item.jobVersionSkillId);
      if (!semanticResult)
        throw new Error(
          `Missing semantic result for job skill requirement: ${item.jobVersionSkillId}`,
        );
      const resumeSkill = semanticResult.evidence
        ? resumeSkillByEvidenceId.get(semanticResult.evidence.id)
        : null;
      return this.mapSemanticResult(
        requirement,
        semanticResult,
        resumeSkill?.id ?? null,
      );
    });
    return {
      applicationId: application.id,
      jobVersionId: application.jobVersionId,
      resumeVersionId: application.resumeVersionId,
      resumeParseRunId: parseRun.id,
      pipelineVersionId: pipeline.id,
      pipelineCode: pipeline.code,
      publicIdentity: {
        applicationId: application.publicId,
        jobVersionId: application.jobVersion.publicId,
        resumeVersionId: application.resumeVersion.publicId,
        resumeParseRunId: parseRun.publicId,
        pipelineVersionId: pipeline.publicId,
      },
      thresholds: {
        matchedThreshold: pipelineConfig.matchedThreshold,
        partialThreshold: pipelineConfig.partialThreshold,
      },
      profile: semantic?.profile ?? null,
      semanticScore: this.calculateSemanticScore(requirements.skills, results),
      results,
    };
  }

  private buildEvidence(
    parseRun: Awaited<
      ReturnType<
        ResumeParseRunsRepository['findLatestSucceededByResumeVersionId']
      >
    > & {},
  ): SemanticEvidence[] {
    const evidence: SemanticEvidence[] = parseRun.skills.map((item) => ({
      id: `resume-skill:${item.id}`,
      text: [item.skill.name, item.evidenceText]
        .filter((value): value is string => !!value?.trim())
        .join('. '),
      kind: 'SKILL',
    }));
    for (const item of parseRun.experiences) {
      if (!item.description?.trim()) continue;
      evidence.push({
        id: `resume-experience:${item.id}`,
        text: item.description.trim(),
        kind: 'EXPERIENCE',
      });
    }
    const intelligence = readResumeIntelligenceProductView(parseRun.rawOutput);
    for (const experience of intelligence?.experiences ?? []) {
      experience.responsibilities.forEach((text, index) => {
        if (!text.trim()) return;
        evidence.push({
          id: `resume-responsibility:${experience.ordinal}:${index}`,
          text: text.trim(),
          kind: 'RESPONSIBILITY',
        });
      });
    }
    return evidence;
  }

  private async matchWithPersistedEmbeddings(
    jobVersionId: bigint,
    resumeParseRunId: bigint,
    requirements: readonly { id: bigint; text: string }[],
    evidence: readonly SemanticEvidence[],
    config: SemanticPipelineConfig,
  ): Promise<{
    profile: EmbeddingProfileIdentity;
    results: PersistedSemanticMatchResult[];
  }> {
    const profile = await this.embeddingPersistence.getProfile();
    this.assertCompatibleEmbeddingProfile(profile, config.embeddingProfile);
    const queryRecords = await this.embeddingPersistence.ensure(
      { sourceType: 'JOB_VERSION', jobVersionId, resumeParseRunId: null },
      requirements.map((item) => ({
        sourceKey: `job-skill:${item.id}`,
        granularity: 'SKILL_REQUIREMENT',
        text: item.text,
      })),
      'retrieval_query',
      profile,
    );
    if (evidence.length === 0)
      return {
        profile,
        results: requirements.map((item) => ({
          requirementId: item.id,
          requirementInputHash: sha256(item.text),
          status: 'UNKNOWN',
          similarity: null,
          normalizedScore: null,
          evidence: null,
        })),
      };

    const documentRecords = await this.embeddingPersistence.ensure(
      { sourceType: 'RESUME_PARSE_RUN', resumeParseRunId, jobVersionId: null },
      evidence.map((item) => ({
        sourceKey: item.id,
        granularity: item.kind,
        text: item.text,
      })),
      'retrieval_document',
      profile,
    );
    const matches = await this.embeddingPersistence.findBestCosineMatches(
      queryRecords.map((item) => item.id),
      documentRecords.map((item) => item.id),
    );
    const matchByQuery = new Map(
      matches.map((item) => [item.querySourceKey, item] as const),
    );
    const evidenceById = new Map(
      evidence.map((item) => [item.id, item] as const),
    );
    return {
      profile,
      results: requirements.map((item) => {
        const match = matchByQuery.get(`job-skill:${item.id}`);
        if (!match)
          throw new InternalServerErrorException(
            'Persisted embedding match could not be resolved',
          );
        const matchedEvidence = evidenceById.get(match.documentSourceKey);
        if (!matchedEvidence)
          throw new InternalServerErrorException(
            'Persisted embedding evidence could not be resolved',
          );
        const similarity = Math.max(-1, Math.min(1, match.similarity));
        return {
          requirementId: item.id,
          requirementInputHash: sha256(item.text),
          status:
            similarity >= config.matchedThreshold
              ? 'MATCHED'
              : similarity >= config.partialThreshold
                ? 'PARTIAL'
                : 'MISSING',
          similarity,
          normalizedScore:
            Math.round(Math.max(0, Math.min(1, similarity)) * 10000) / 100,
          evidence: {
            id: matchedEvidence.id,
            text: matchedEvidence.text,
            kind: matchedEvidence.kind,
            inputHash: sha256(matchedEvidence.text),
          },
        };
      }),
    };
  }

  private mapSemanticResult(
    requirement: JobSkillRequirement,
    result: PersistedSemanticMatchResult,
    resumeSkillId: bigint | null,
  ): SemanticSkillResult {
    return {
      jobVersionSkillId: requirement.jobVersionSkillId,
      skillId: requirement.skillId,
      name: requirement.name,
      resumeSkillId,
      status: result.status,
      signal: 'SEMANTIC',
      similarityScore: result.similarity,
      normalizedScore: result.normalizedScore,
      evidenceText: result.evidence?.text ?? null,
      requirementInputHash: result.requirementInputHash,
      evidenceInputHash: result.evidence?.inputHash ?? null,
    };
  }

  private calculateSemanticScore(
    requirements: readonly JobSkillRequirement[],
    results: readonly SemanticSkillResult[],
  ): number | null {
    const weightByRequirement = new Map(
      requirements.map(
        (item) =>
          [item.jobVersionSkillId, new Prisma.Decimal(item.weight)] as const,
      ),
    );
    let weighted = new Prisma.Decimal(0);
    let total = new Prisma.Decimal(0);
    for (const result of results) {
      if (result.signal !== 'SEMANTIC' || result.normalizedScore == null)
        continue;
      const weight = weightByRequirement.get(result.jobVersionSkillId);
      if (!weight) continue;
      weighted = weighted.add(weight.mul(result.normalizedScore));
      total = total.add(weight);
    }
    return total.isZero()
      ? null
      : Number(weighted.div(total).toDecimalPlaces(2).toFixed(2));
  }

  private readPipelineConfig(config: unknown): SemanticPipelineConfig {
    if (!this.isRecord(config))
      throw new InternalServerErrorException(
        'Semantic matching pipeline config is invalid',
      );
    const matchedThreshold = config.matchedThreshold;
    const partialThreshold = config.partialThreshold;
    const embeddingProfile = config.embeddingProfile;
    if (
      typeof matchedThreshold !== 'number' ||
      !Number.isFinite(matchedThreshold) ||
      matchedThreshold < -1 ||
      matchedThreshold > 1 ||
      typeof partialThreshold !== 'number' ||
      !Number.isFinite(partialThreshold) ||
      partialThreshold < -1 ||
      partialThreshold > 1 ||
      partialThreshold >= matchedThreshold ||
      !this.isRecord(embeddingProfile) ||
      typeof embeddingProfile.provider !== 'string' ||
      !embeddingProfile.provider.trim() ||
      typeof embeddingProfile.model !== 'string' ||
      !embeddingProfile.model.trim() ||
      typeof embeddingProfile.revision !== 'string' ||
      !embeddingProfile.revision.trim() ||
      typeof embeddingProfile.outputDimension !== 'number' ||
      !Number.isInteger(embeddingProfile.outputDimension) ||
      embeddingProfile.outputDimension <= 0 ||
      typeof embeddingProfile.normalized !== 'boolean'
    )
      throw new InternalServerErrorException(
        'Semantic matching pipeline config is invalid',
      );
    return {
      matchedThreshold,
      partialThreshold,
      embeddingProfile: {
        provider: embeddingProfile.provider,
        model: embeddingProfile.model,
        revision: embeddingProfile.revision,
        outputDimension: embeddingProfile.outputDimension,
        normalized: embeddingProfile.normalized,
      },
    };
  }

  private assertCompatibleEmbeddingProfile(
    actual: EmbeddingProfileIdentity,
    expected: SemanticPipelineConfig['embeddingProfile'],
  ) {
    if (
      actual.provider !== expected.provider ||
      actual.model !== expected.model ||
      actual.revision !== expected.revision ||
      actual.outputDimension !== expected.outputDimension ||
      actual.normalized !== expected.normalized
    )
      throw new InternalServerErrorException(
        'Semantic matching embedding profile does not match pipeline config',
      );
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
