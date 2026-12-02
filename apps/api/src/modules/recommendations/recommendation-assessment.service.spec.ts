import { describe, expect, it, jest } from '@jest/globals';
import type {
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
} from '@hiresense/types';
import type { ConfigService } from '@nestjs/config';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { AiInferenceService } from '../../infrastructure/ai/ai-inference.service';
import type {
  InferenceGenerationPlan,
  InferenceGenerationResult,
  InferenceModelIdentity,
} from '../../infrastructure/ai/inference.types';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import {
  RecommendationAssessmentService,
  recommendationAssessmentKey,
} from './recommendation-assessment.service';
import type { RecommendationRequirementVerifier } from './recommendation-requirement-verifier.service';
import {
  buildJobRecommendationEvidence,
  buildRecommendationPairRequest,
  buildResumeRecommendationEvidence,
  type RecommendationJobSource,
} from './recommendation-evidence';

const runtimeIdentity: InferenceModelIdentity = {
  provider: 'huggingface',
  model: 'boundary-only',
  revision: 'a'.repeat(64),
  device: 'cpu',
  dtype: 'float32',
  configHash: 'b'.repeat(64),
  maxContextLength: 8192,
  decoder: {
    algorithm: 'test',
    dependency: 'lm-format-enforcer',
    version: '0.11.3',
  },
};

/** The router is faked at its public methods; everything else is the real service. */
function newService(
  ai: Record<string, unknown> = {},
  verifier: Pick<RecommendationRequirementVerifier, 'identity' | 'verify'> = {
    identity: null,
    verify: async (assessment) => assessment,
  },
) {
  return new RecommendationAssessmentService(
    ai as unknown as AiInferenceService,
    {
      getOrThrow: () => ({
        recommendationMaxNewTokens: 3072,
        recommendationTimeoutMs: 120_000,
      }),
    } as unknown as ConfigService,
    verifier as RecommendationRequirementVerifier,
  );
}

function pair(overrides: Partial<RecommendationJobSource> = {}) {
  const resume = buildResumeRecommendationEvidence({
    rawText:
      'Backend Engineer | engineer@example.com | platform\nBuild reliable APIs.',
  });
  const job = buildJobRecommendationEvidence({
    title: 'Backend Engineer',
    summary: null,
    description: 'Build reliable services.',
    responsibilities: 'Build APIs.',
    requirements: null,
    ...overrides,
  });
  const request = buildRecommendationPairRequest('parse', 'job', resume, job);
  const citations = [
    {
      source: 'RESUME' as const,
      unitId: request.resumeEvidence[0]!.id,
      quote: 'Backend Engineer',
    },
    {
      source: 'JOB' as const,
      unitId: request.jobEvidence[0]!.id,
      quote: 'Backend Engineer',
    },
  ];
  const assessment: RecommendationPairAssessmentResponse = {
    version: '1',
    resumeParseRunId: 'parse',
    jobVersionId: 'job',
    inputHash: request.inputHash,
    profile: {
      provider: 'fake',
      model: 'boundary-only',
      revision: 'a'.repeat(64),
      device: 'cpu',
      dtype: 'float32',
      configHash: 'b'.repeat(64),
      promptVersion: 'recommendation-pair-v8',
      schemaVersion: '1',
      maxContextLength: 8192,
      maxNewTokens: 3072,
      temperature: 0,
    },
    role: { status: 'DIRECT', citations },
    responsibilities: { status: 'DIRECT', citations },
    domain: { status: 'UNKNOWN', citations: [] },
    requirements: [],
    context: {
      omittedResumeUnits: 0,
      omittedJobUnits: 0,
      omittedRequirements: 0,
      selectedResumeUnitIds: request.resumeEvidence.map((unit) => unit.id),
      selectedJobUnitIds: request.jobEvidence.map((unit) => unit.id),
      selectedRequirementIds: [],
    },
    warnings: [],
  };
  return { resume, job, request, assessment };
}

describe('RecommendationAssessmentService source boundary', () => {
  it('rejects quotations spanning redacted PII even when they match the sanitized submitted unit', () => {
    const { resume, job, request, assessment } = pair();
    const unit = request.resumeEvidence[0]!;
    assessment.role.citations[0]!.quote = unit.text;
    const service = newService();
    expect(() => service.validate(assessment, request, resume, job)).toThrow(
      'does not match its source',
    );
  });
  it('rejects request units fabricated after source selection before making an inference request', async () => {
    const { resume, job, request } = pair();
    request.resumeEvidence[0] = {
      ...request.resumeEvidence[0]!,
      text: 'Invented occupational history',
    };
    const { inputHash: _old, ...body } = request;
    request.inputHash = recommendationHash(body);
    const generate = jest.fn();
    const service = newService({ generate });
    await expect(service.assess(request, resume, job)).rejects.toThrow(
      'does not match its source',
    );
    expect(generate).not.toHaveBeenCalled();
  });
  it('binds reusable judgments to the actual immutable loaded profile', () => {
    const { assessment, request } = pair();
    const first = recommendationAssessmentKey(
      request.inputHash,
      assessment.profile,
    );
    const changed = recommendationAssessmentKey(request.inputHash, {
      ...assessment.profile,
      revision: 'c'.repeat(64),
    });
    expect(first).not.toBe(changed);
    expect(first).not.toBe(
      recommendationAssessmentKey('d'.repeat(64), assessment.profile),
    );
  });
  it('assesses a source-cited JD whose tasks are only in description', () => {
    const { assessment, request, resume, job } = pair({
      responsibilities: null,
      description: 'Develop backend software services.',
    });
    const service = newService();
    expect(service.validate(assessment, request, resume, job).relevance).toBe(
      'DIRECT_RELEVANCE',
    );
  });
});

const historicalProfile = (
  assessment: RecommendationPairAssessmentResponse,
) => ({
  ...assessment.profile,
  promptVersion: 'recommendation-pair-v7',
});

describe('recommendation identity across v7 and v8', () => {
  it('reproduces the historical v7 key from the stored profile and keys fresh v8 separately', () => {
    const { assessment, request } = pair();
    const v7 = historicalProfile(assessment);
    expect(recommendationAssessmentKey(request.inputHash, v7)).toBe(
      recommendationHash({
        inputHash: request.inputHash,
        llmProfile: v7,
        policyVersion: 'grounded-recommendations-v1',
        promptVersion: 'recommendation-pair-v7',
        schemaVersion: '1',
      }),
    );
    expect(
      recommendationAssessmentKey(request.inputHash, assessment.profile),
    ).toBe(
      recommendationHash({
        inputHash: request.inputHash,
        llmProfile: assessment.profile,
        policyVersion: 'grounded-recommendations-v1',
        promptVersion: 'recommendation-pair-v8',
        schemaVersion: '1',
      }),
    );
    expect(recommendationAssessmentKey(request.inputHash, v7)).not.toBe(
      recommendationAssessmentKey(request.inputHash, assessment.profile),
    );
  });
  it('reads stored v7 and v8 assessments but rejects unknown prompt versions', () => {
    const { assessment, request, resume, job } = pair();
    const service = newService();
    const v8 = service.validate(assessment, request, resume, job);
    expect(v8.assessmentKey).toBe(
      recommendationAssessmentKey(request.inputHash, assessment.profile),
    );
    const v7 = service.validate(
      { ...assessment, profile: historicalProfile(assessment) },
      request,
      resume,
      job,
    );
    expect(v7.assessmentKey).toBe(
      recommendationAssessmentKey(
        request.inputHash,
        historicalProfile(assessment),
      ),
    );
    expect(() =>
      service.validate(
        {
          ...assessment,
          profile: {
            ...assessment.profile,
            promptVersion: 'recommendation-pair-v6',
          },
        },
        request,
        resume,
        job,
      ),
    ).toThrow('Recommendation assessment response is invalid');
  });
  it('validates local and remote runtime identities with their own rules', () => {
    const { assessment, request, resume, job } = pair();
    const service = newService();
    const remote = {
      ...assessment.profile,
      provider: 'anthropic',
      revision: 'deployment-2026-11',
      device: 'remote',
      dtype: 'api',
      maxContextLength: 1_100_000,
    };
    expect(
      service.validate({ ...assessment, profile: remote }, request, resume, job)
        .relevance,
    ).toBe('DIRECT_RELEVANCE');
    for (const profile of [
      { ...assessment.profile, revision: 'main' },
      { ...remote, device: 'cpu' },
      { ...remote, revision: '' },
    ])
      expect(() =>
        service.validate({ ...assessment, profile }, request, resume, job),
      ).toThrow();
  });
});

describe('RecommendationAssessmentService inference boundary', () => {
  function output(request: RecommendationPairAssessmentRequest) {
    const citations = {
      RESUME: {
        source: 'RESUME',
        unitId: request.resumeEvidence[0]!.id,
        quote: 'Backend Engineer',
      },
      JOB: {
        source: 'JOB',
        unitId: request.jobEvidence[0]!.id,
        quote: 'Backend Engineer',
      },
    };
    return {
      role: { status: 'DIRECT', citations },
      responsibilities: { status: 'DIRECT', citations },
      domain: { status: 'UNKNOWN', citations: {} },
      requirements: {},
    };
  }

  it('composes the profile from the runtime identity and never initializes the model', async () => {
    const getLlmProfile = jest.fn(
      async (_metadata?: unknown, _init?: boolean) => ({
        state: 'READY' as const,
        configuredFingerprint: 'e'.repeat(64),
        profile: runtimeIdentity,
      }),
    );
    const service = newService({ getLlmProfile });
    const profile = await service.getProfile({ requestId: 'req' });
    expect(getLlmProfile).toHaveBeenCalledWith({ requestId: 'req' }, false);
    expect(profile).toMatchObject({
      state: 'READY',
      configuredFingerprint: 'e'.repeat(64),
      profile: {
        provider: 'huggingface',
        revision: runtimeIdentity.revision,
        promptVersion: 'recommendation-pair-v8',
        maxNewTokens: 3072,
        temperature: 0,
      },
    });
    const unloaded = newService({
      getLlmProfile: async () => ({
        state: 'UNINITIALIZED' as const,
        configuredFingerprint: 'e'.repeat(64),
        profile: null,
      }),
    });
    expect((await unloaded.getProfile()).profile).toBeNull();
  });

  it('generates through the inference router and returns a validated, identity-bound judgment', async () => {
    const { request, resume, job } = pair();
    const generate = jest.fn(
      async (
        plan: InferenceGenerationPlan,
        _metadata?: unknown,
      ): Promise<InferenceGenerationResult> => {
        const attempt = await plan.buildRequest(
          'local',
          runtimeIdentity,
          100_000,
        );
        expect(attempt.jsonSchema).toBeDefined();
        expect(attempt.maxNewTokens).toBe(3072);
        return {
          text: JSON.stringify(output(request)),
          tokensGenerated: 20,
          finishReason: 'stop',
          identity: runtimeIdentity,
          target: 'local',
        };
      },
    );
    const countTokens = jest.fn(async () => ({
      tokens: 10,
      identity: runtimeIdentity,
    }));
    const service = newService({ generate, countTokens });
    const result = await service.assess(request, resume, job, {
      requestId: 'req',
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0].purpose).toBe('recommendation');
    expect(generate.mock.calls[0]![1]).toEqual({ requestId: 'req' });
    expect(result.relevance).toBe('DIRECT_RELEVANCE');
    expect(result.assessment.profile.promptVersion).toBe(
      'recommendation-pair-v8',
    );
    expect(result.assessmentKey).toBe(
      recommendationAssessmentKey(request.inputHash, result.assessment.profile),
    );
  });

  it('maps generic inference failures to pair-local codes without echoing vendor text', async () => {
    const { request, resume, job } = pair();
    for (const [code, expected] of [
      ['AI_INVALID_RESPONSE', 'PAIR_ASSESSMENT_INVALID_OUTPUT'],
      ['LLM_CONTEXT_TOO_LARGE', 'RECOMMENDATION_CONTEXT_TOO_LARGE'],
      ['AI_TIMEOUT', 'AI_TIMEOUT'],
      ['LLM_BUSY', 'LLM_BUSY'],
    ] as const) {
      const service = newService({
        generate: async () => {
          throw new AiClientError(code, 'PRIVATE vendor body');
        },
      });
      const error = await service
        .assess(request, resume, job)
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: expected });
      expect((error as Error).message).not.toContain('PRIVATE');
    }
  });

  it('rejects a model output whose citation is not in the validated source', async () => {
    const { request, resume, job } = pair();
    const bad = output(request);
    bad.role.citations.RESUME.quote = 'Frontend Engineer';
    const service = newService({
      countTokens: async () => ({ tokens: 10, identity: runtimeIdentity }),
      generate: async (plan: InferenceGenerationPlan) => {
        await plan.buildRequest('local', runtimeIdentity, 100_000);
        return {
          text: JSON.stringify(bad),
          tokensGenerated: null,
          finishReason: 'stop' as const,
          identity: runtimeIdentity,
          target: 'local' as const,
        };
      },
    });
    await expect(service.assess(request, resume, job)).rejects.toMatchObject({
      code: 'PAIR_ASSESSMENT_INVALID_EVIDENCE',
    });
  });

  function generating(request: RecommendationPairAssessmentRequest) {
    return {
      countTokens: async () => ({ tokens: 10, identity: runtimeIdentity }),
      generate: async (plan: InferenceGenerationPlan) => {
        await plan.buildRequest('local', runtimeIdentity, 100_000);
        return {
          text: JSON.stringify(output(request)),
          tokensGenerated: null,
          finishReason: 'stop' as const,
          identity: runtimeIdentity,
          target: 'local' as const,
        };
      },
    };
  }

  it('verifies the generated judgment and binds the verifier into the identity', async () => {
    const { request, resume, job } = pair();
    const verify = jest.fn(
      async (assessment: RecommendationPairAssessmentResponse) => ({
        ...assessment,
        warnings: [
          ...assessment.warnings,
          'RECOMMENDATION_CITATION_UNSUPPORTED:1',
        ],
      }),
    );
    const verified = await newService(generating(request), {
      identity: 'requirement-support-v1:jev-1.14.0:0.8',
      verify,
    }).assess(request, resume, job);
    const plain = await newService(generating(request)).assess(
      request,
      resume,
      job,
    );
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0].role.status).toBe('DIRECT');
    expect(verified.assessment.warnings).toEqual([
      'RECOMMENDATION_CITATION_UNSUPPORTED:1',
    ]);
    // An unverified and a verified judgment of the same pair must never share a key.
    expect(verified.assessment.profile.configHash).not.toBe(
      plain.assessment.profile.configHash,
    );
    expect(verified.assessmentKey).not.toBe(plain.assessmentKey);
  });

  it('fails the pair instead of returning an unverified judgment, without echoing vendor text', async () => {
    const { request, resume, job } = pair();
    const error = await newService(generating(request), {
      identity: 'requirement-support-v1:jev-1.14.0:0.8',
      verify: async () => {
        throw new AiClientError('AI_UNAVAILABLE', 'PRIVATE vendor body', 503);
      },
    })
      .assess(request, resume, job)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect((error as Error).message).not.toContain('PRIVATE');
  });
});
