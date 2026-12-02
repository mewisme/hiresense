import type {
  AiRequestMetadata,
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationProfileResponse,
  RecommendationPublicAssessment,
  RecommendationRelevance,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiLlmConfig } from '../../config/ai.config';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { AiInferenceService } from '../../infrastructure/ai/ai-inference.service';
import {
  recommendationHash,
  validateRecommendationAssessment,
  validateRecommendationProfile,
  validateRecommendationRequest,
} from '../../infrastructure/ai/recommendation-validation';
import {
  composeRecommendationProfile,
  createRecommendationGeneration,
} from './recommendation-generation';
import {
  type RecommendationEvidenceDocument,
  validateRecommendationSourceQuote,
} from './recommendation-evidence';
import { RecommendationRequirementVerifier } from './recommendation-requirement-verifier.service';
import {
  classifyRecommendation,
  RECOMMENDATION_POLICY_VERSION,
} from './recommendation-ranking';

export interface ValidatedRecommendationAssessment {
  assessment: RecommendationPairAssessmentResponse;
  relevance: RecommendationRelevance;
  assessmentKey: string;
}

/** Generic inference failures that mean this pair cannot be judged, not that the platform is down. */
const GENERATION_CODES: Record<string, string> = {
  AI_INVALID_RESPONSE: 'PAIR_ASSESSMENT_INVALID_OUTPUT',
  LLM_INVALID_JSON: 'PAIR_ASSESSMENT_INVALID_OUTPUT',
  LLM_SCHEMA_INVALID: 'PAIR_ASSESSMENT_INVALID_OUTPUT',
  LLM_CONTEXT_TOO_LARGE: 'RECOMMENDATION_CONTEXT_TOO_LARGE',
};

/**
 * Identity includes the actual loaded profile, never just a floating configured
 * revision. Prompt/schema versions come from the profile so stored historical
 * (v7) judgments reproduce their original key while fresh ones key under v8.
 */
export function recommendationAssessmentKey(
  inputHash: string,
  profile: RecommendationLlmProfile,
): string {
  return recommendationHash({
    inputHash,
    llmProfile: profile,
    policyVersion: RECOMMENDATION_POLICY_VERSION,
    promptVersion: profile.promptVersion,
    schemaVersion: profile.schemaVersion,
  });
}

/** Upstream failures must not carry document text into persisted run diagnostics. */
function maskFailure(error: unknown): unknown {
  if (!(error instanceof AiClientError)) return error;
  return new AiClientError(
    GENERATION_CODES[error.code] ?? error.code,
    'Recommendation assessment request failed',
    error.statusCode,
  );
}

@Injectable()
export class RecommendationAssessmentService {
  constructor(
    private readonly ai: AiInferenceService,
    private readonly config: ConfigService,
    private readonly verifier: RecommendationRequirementVerifier,
  ) {}

  private get llm(): AiLlmConfig {
    return this.config.getOrThrow<AiLlmConfig>('ai.llm');
  }

  /** Metadata only: composes the recommendation identity from the runtime's actual one. */
  async getProfile(
    metadata?: AiRequestMetadata,
    initialize = false,
  ): Promise<RecommendationProfileResponse> {
    const runtime = await this.ai.getLlmProfile(metadata, initialize);
    return validateRecommendationProfile({
      state: runtime.state,
      configuredFingerprint: runtime.configuredFingerprint,
      profile: runtime.profile
        ? composeRecommendationProfile(
            runtime.profile,
            this.llm.recommendationMaxNewTokens,
            this.verifier.identity,
          )
        : null,
    });
  }

  async assess(
    input: RecommendationPairAssessmentRequest,
    resume: RecommendationEvidenceDocument,
    job: RecommendationEvidenceDocument,
    metadata?: AiRequestMetadata,
  ) {
    this.validateInputSources(input, resume, job);
    const llm = this.llm;
    const generation = createRecommendationGeneration({
      request: input,
      maxNewTokens: llm.recommendationMaxNewTokens,
      timeoutMs: llm.recommendationTimeoutMs,
      verification: this.verifier.identity,
      countTokens: (tokenInput) => this.ai.countTokens(tokenInput, metadata),
    });
    let result;
    try {
      result = await this.ai.generate(generation.plan, metadata);
    } catch (error) {
      throw maskFailure(error);
    }
    const resolved = generation.resolve(result);
    let verified;
    try {
      verified = await this.verifier.verify(resolved, input, metadata);
    } catch (error) {
      throw maskFailure(error);
    }
    return this.validate(verified, input, resume, job);
  }

  /** The same check gates fresh inference and same-candidate checkpoint reuse. */
  validate(
    value: unknown,
    input: RecommendationPairAssessmentRequest,
    resume: RecommendationEvidenceDocument,
    job: RecommendationEvidenceDocument,
  ): ValidatedRecommendationAssessment {
    this.validateInputSources(input, resume, job);
    const assessment = validateRecommendationAssessment(value, input);
    for (const judgment of [
      assessment.role,
      assessment.responsibilities,
      assessment.domain,
      ...assessment.requirements,
    ]) {
      for (const citation of judgment.citations) {
        const source = citation.source === 'RESUME' ? resume : job;
        if (
          !validateRecommendationSourceQuote(
            source,
            citation.unitId,
            citation.quote,
          )
        ) {
          throw new AiClientError(
            'PAIR_ASSESSMENT_INVALID_EVIDENCE',
            'Recommendation citation does not match its source',
          );
        }
      }
    }
    return {
      assessment,
      relevance: classifyRecommendation(assessment),
      assessmentKey: recommendationAssessmentKey(
        input.inputHash,
        assessment.profile,
      ),
    };
  }

  /** Public so the pair gateway validates sources before persisting them. */
  validateInputSources(
    input: RecommendationPairAssessmentRequest,
    resume: RecommendationEvidenceDocument,
    job: RecommendationEvidenceDocument,
  ): void {
    validateRecommendationRequest(input);
    const coverage = input.sourceCoverage;
    if (
      coverage.totalResumeUnits !== resume.units.length ||
      coverage.totalJobUnits !== job.units.length ||
      coverage.totalRequirements !== job.requirements.length
    ) {
      throw new AiClientError(
        'PAIR_ASSESSMENT_INVALID_EVIDENCE',
        'Recommendation source coverage is invalid',
      );
    }
    for (const [units, document] of [
      [input.resumeEvidence, resume],
      [input.jobEvidence, job],
    ] as const) {
      const canonical = new Map(document.units.map((unit) => [unit.id, unit]));
      for (const unit of units) {
        const original = canonical.get(unit.id);
        const span = document.spans[unit.id];
        if (
          !original ||
          !span ||
          recommendationHash(original) !== recommendationHash(unit) ||
          span.sanitized !== unit.text
        ) {
          throw new AiClientError(
            'PAIR_ASSESSMENT_INVALID_EVIDENCE',
            'Recommendation unit does not match its source',
          );
        }
      }
    }
    const canonicalRequirements = new Map(
      job.requirements.map((unit) => [unit.id, unit]),
    );
    for (const requirement of input.requirements) {
      if (
        recommendationHash(
          canonicalRequirements.get(requirement.id) ?? null,
        ) !== recommendationHash(requirement)
      ) {
        throw new AiClientError(
          'PAIR_ASSESSMENT_INVALID_EVIDENCE',
          'Recommendation requirement does not match its source',
        );
      }
    }
  }
}

/** No model prose, identity, unit IDs, or numeric confidence crosses the product boundary. */
export function toPublicRecommendationAssessment(
  assessment: RecommendationPairAssessmentResponse,
  request: RecommendationPairAssessmentRequest,
): RecommendationPublicAssessment | null {
  const relevance = classifyRecommendation(assessment);
  if (relevance !== 'DIRECT_RELEVANCE' && relevance !== 'ADJACENT_RELEVANCE')
    return null;
  const axis = (judgment: RecommendationPairAssessmentResponse['role']) => ({
    status: judgment.status,
    citations: judgment.citations.map(({ source, quote }) => ({
      source,
      quote,
    })),
  });
  const requirements = new Map(
    request.requirements.map((unit) => [unit.id, unit]),
  );
  return {
    state: 'ASSESSED',
    relevance,
    explanation: {
      role: axis(assessment.role),
      responsibilities: axis(assessment.responsibilities),
      domain: axis(assessment.domain),
      requirements: assessment.requirements.map((judgment) => {
        const requirement = requirements.get(judgment.requirementId);
        if (!requirement)
          throw new AiClientError(
            'PAIR_ASSESSMENT_INVALID_EVIDENCE',
            'Recommendation requirement source is unavailable',
          );
        return {
          text: requirement.text,
          priority: requirement.priority,
          status: judgment.status,
          citations: judgment.citations.map(({ source, quote }) => ({
            source,
            quote,
          })),
        };
      }),
    },
    warnings:
      assessment.context.omittedResumeUnits ||
      assessment.context.omittedJobUnits ||
      assessment.context.omittedRequirements
        ? ['RECOMMENDATION_CONTEXT_OMITTED']
        : [],
  };
}
