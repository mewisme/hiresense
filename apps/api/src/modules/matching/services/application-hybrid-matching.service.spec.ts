import { describe, expect, it, jest } from '@jest/globals';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import type { HybridApplicationMatchingInputs } from '../types/application-matching-execution.type';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './application-semantic-skill-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';

const applicationId = 1n;
const jobVersionId = 2n;
const resumeVersionId = 3n;
const resumeParseRunId = 4n;

const pipeline = {
  id: 5n,
  publicId: 'Pipeline0003',
  code: 'matching-hybrid-v3',
  config: {
    formulaVersion: 'hybrid-weighted-components-v3',
    components: {
      skill_exact: 0.45,
      skill_semantic: 0.15,
      experience: 0.25,
      education: 0.15,
    },
  },
};

const baseline = {
  applicationId,
  jobVersionId,
  resumeVersionId,
  resumeParseRunId,
  pipelineVersionId: 6n,
  pipelineCode: 'matching-baseline-v1',
  publicIdentity: {
    applicationId: 'Applicat0001',
    jobVersionId: 'JobVer000001',
    resumeVersionId: 'Version000001',
    resumeParseRunId: 'ParseRun00001',
    pipelineVersionId: 'Pipeline0001',
  },
  skillScore: {
    formulaVersion: 'skill-weighted-exact-v1',
    score: 50,
    matchedWeight: '1',
    totalWeight: '2',
  },
  experienceScore: {
    formulaVersion: 'experience-minimum-v1',
    status: 'MET',
    score: 100,
    requiredMinMonths: 24,
    preferredMaxMonths: null,
    knownExperienceMonths: 36,
    summedExperienceMonths: 36,
    experienceMonthsSource: 'UNIQUE_INTERVALS',
    quantifiedEntryCount: 1,
    unknownEntryCount: 0,
  },
  educationScore: {
    formulaVersion: 'education-minimum-degree-v1',
    status: 'MET',
    score: 80,
    requiredMinDegree: 'BACHELOR',
    requiredMinLevel: 3,
    highestDegree: 'BACHELOR',
    highestLevel: 3,
    entryCount: 1,
    normalizedEntryCount: 1,
    unknownEntryCount: 0,
    matchedEvidence: null,
  },
  skillResults: {
    persistence: [
      {
        jobVersionSkillId: 10n,
        resumeSkillId: 12n,
        status: 'MATCHED' as const,
        similarityScore: null,
        evidenceText: 'TypeScript',
      },
      {
        jobVersionSkillId: 13n,
        resumeSkillId: null,
        status: 'MISSING' as const,
        similarityScore: null,
        evidenceText: null,
      },
    ],
  },
};

const semantic = {
  applicationId,
  jobVersionId,
  resumeVersionId,
  resumeParseRunId,
  pipelineVersionId: 7n,
  pipelineCode: 'matching-semantic-v1.1',
  publicIdentity: {
    applicationId: 'Applicat0001',
    jobVersionId: 'JobVer000001',
    resumeVersionId: 'Version000001',
    resumeParseRunId: 'ParseRun00001',
    pipelineVersionId: 'Pipeline0002',
  },
  thresholds: { matchedThreshold: 0.7, partialThreshold: 0.6 },
  profile: {
    provider: 'sentence-transformers',
    model: 'BAAI/bge-m3',
    revision: 'revision',
    device: 'cuda',
    dtype: 'float16',
    outputDimension: 1024,
    maxLength: 8192,
    normalized: true,
    configHash: 'a'.repeat(64),
  },
  semanticScore: 72,
  results: [
    {
      jobVersionSkillId: 10n,
      skillId: 11n,
      name: 'TypeScript',
      resumeSkillId: 12n,
      status: 'MATCHED' as const,
      signal: 'EXACT' as const,
      similarityScore: null,
      normalizedScore: null,
      evidenceText: 'TypeScript',
      requirementInputHash: null,
      evidenceInputHash: null,
    },
    {
      jobVersionSkillId: 13n,
      skillId: 14n,
      name: 'Financial analysis',
      resumeSkillId: null,
      status: 'MATCHED' as const,
      signal: 'SEMANTIC' as const,
      similarityScore: 0.72,
      normalizedScore: 72,
      evidenceText: 'Phân tích báo cáo tài chính',
      requirementInputHash: 'b'.repeat(64),
      evidenceInputHash: 'c'.repeat(64),
    },
  ],
};

function createService(
  options: {
    baseline?: typeof baseline;
    semantic?: typeof semantic;
    semanticError?: Error;
  } = {},
) {
  const baselineCalculate = jest.fn(() => options.baseline ?? baseline);
  const semanticCalculate = jest.fn(async () => {
    if (options.semanticError) throw options.semanticError;
    return options.semantic ?? semantic;
  });
  const inputs = {
    application: { id: applicationId },
    parseRun: { id: resumeParseRunId },
    requirements: { jobVersionId },
    pipeline,
    baselinePipeline: { id: 6n, isActive: false },
    semanticPipeline: { id: 7n, isActive: false },
  } as unknown as HybridApplicationMatchingInputs;
  const service = new ApplicationHybridMatchingService(
    {
      calculate: baselineCalculate,
    } as unknown as ApplicationBaselineMatchingService,
    {
      calculate: semanticCalculate,
    } as unknown as ApplicationSemanticSkillMatchingService,
    new BaselineOverallMatchingService(),
  );
  return { service, inputs, baselineCalculate, semanticCalculate };
}

describe('ApplicationHybridMatchingService', () => {
  it('combines exact, semantic, experience and education with configured weights', async () => {
    const { service, inputs } = createService();
    const result = await service.calculate(inputs);

    expect(result.overall).toMatchObject({
      formulaVersion: 'hybrid-weighted-components-v3',
      score: 70.3,
      status: 'COMPLETE',
    });
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_EXACT',
          rawScore: 50,
          weight: '0.45',
          weightedScore: 22.5,
        }),
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: 72,
          weight: '0.15',
          weightedScore: 10.8,
          details: expect.objectContaining({
            attribution: [
              expect.objectContaining({
                jobVersionSkillId:
                  semantic.results[1]!.jobVersionSkillId.toString(),
                requirementInputHash: 'b'.repeat(64),
                evidenceInputHash: 'c'.repeat(64),
              }),
            ],
          }),
        }),
      ]),
    );
  });

  it('renormalizes available weights when semantic fallback is not applicable', async () => {
    const allExact = {
      ...semantic,
      semanticScore: null,
      profile: null,
      results: semantic.results.slice(0, 1),
    } as unknown as typeof semantic;
    const perfectBaseline = {
      ...baseline,
      skillScore: { ...baseline.skillScore, score: 100, matchedWeight: '2' },
      educationScore: { ...baseline.educationScore, score: 100 },
    };
    const { service, inputs } = createService({
      baseline: perfectBaseline,
      semantic: allExact,
    });
    const result = await service.calculate(inputs);

    expect(result.overall.score).toBe(100);
    expect(result.overall.status).toBe('PARTIAL');
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: null,
          weight: '0',
          weightedScore: null,
          details: expect.objectContaining({ status: 'NOT_APPLICABLE' }),
        }),
      ]),
    );
  });

  const noRequirementBaseline = {
    ...baseline,
    skillScore: {
      ...baseline.skillScore,
      score: 100,
      matchedWeight: '0',
      totalWeight: '0',
    },
    experienceScore: {
      ...baseline.experienceScore,
      status: 'NOT_REQUIRED',
      score: 100,
      requiredMinMonths: null,
    },
    educationScore: {
      ...baseline.educationScore,
      status: 'NOT_REQUIRED',
      score: 100,
      requiredMinDegree: null,
    },
  } as unknown as typeof baseline;
  const noSemantic = {
    ...semantic,
    semanticScore: null,
    profile: null,
    results: [],
  } as unknown as typeof semantic;

  it('excludes not-required components from the overall and renormalizes (v3)', async () => {
    const { service, inputs } = createService({
      baseline: {
        ...noRequirementBaseline,
        skillScore: { ...baseline.skillScore, score: 50 },
      } as unknown as typeof baseline,
      semantic: noSemantic,
    });
    const result = await service.calculate(inputs);

    expect(result.overall.score).toBe(50);
    expect(result.overall.status).toBe('PARTIAL');
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'EXPERIENCE',
          rawScore: null,
          weight: '0',
          weightedScore: null,
          details: expect.objectContaining({
            status: 'NOT_APPLICABLE',
            notRequired: true,
          }),
        }),
        expect.objectContaining({
          componentCode: 'EDUCATION',
          rawScore: null,
          weight: '0',
          details: expect.objectContaining({
            status: 'NOT_APPLICABLE',
            notRequired: true,
          }),
        }),
        expect.objectContaining({
          componentCode: 'SKILL_EXACT',
          rawScore: 50,
          weight: '1',
          weightedScore: 50,
        }),
      ]),
    );
  });

  it('excludes exact skills with zero requirement weight (v3)', async () => {
    const { service, inputs } = createService({
      baseline: {
        ...noRequirementBaseline,
        experienceScore: baseline.experienceScore,
        educationScore: baseline.educationScore,
      } as unknown as typeof baseline,
      semantic: noSemantic,
    });
    const result = await service.calculate(inputs);

    // experience 100 * 0.25/0.4 + education 80 * 0.15/0.4 = 92.5
    expect(result.overall.score).toBe(92.5);
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_EXACT',
          rawScore: null,
          weight: '0',
          details: expect.objectContaining({
            status: 'NOT_APPLICABLE',
            notRequired: true,
          }),
        }),
      ]),
    );
  });

  it('returns a null overall when no component has a requirement', async () => {
    const { service, inputs } = createService({
      baseline: noRequirementBaseline,
      semantic: noSemantic,
    });
    const result = await service.calculate(inputs);

    expect(result.overall).toMatchObject({ score: null, status: 'UNKNOWN' });
    expect(result.persistence.overallScore).toBeNull();
    expect(result.components.every((c) => c.rawScore === null)).toBe(true);
  });

  it('still counts a real experience zero when other components are not required', async () => {
    const { service, inputs } = createService({
      baseline: {
        ...noRequirementBaseline,
        experienceScore: {
          ...baseline.experienceScore,
          status: 'MISSING',
          score: 0,
          knownExperienceMonths: 0,
        },
      } as unknown as typeof baseline,
      semantic: noSemantic,
    });
    const result = await service.calculate(inputs);

    expect(result.overall).toMatchObject({ score: 0, status: 'PARTIAL' });
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'EXPERIENCE',
          rawScore: 0,
          weight: '1',
        }),
      ]),
    );
  });

  it('keeps legacy v2 semantics: NOT_REQUIRED components count as 100', async () => {
    const { service, inputs } = createService({
      baseline: noRequirementBaseline,
      semantic: noSemantic,
    });
    const legacy = {
      ...inputs,
      pipeline: {
        ...inputs.pipeline,
        config: {
          ...(inputs.pipeline.config as Record<string, unknown>),
          formulaVersion: 'hybrid-weighted-components-v2',
        },
      },
    } as HybridApplicationMatchingInputs;
    const result = await service.calculate(legacy);

    expect(result.overall).toMatchObject({
      formulaVersion: 'hybrid-weighted-components-v2',
      score: 100,
    });
  });

  it('rejects pipelines with an unsupported hybrid formula version', async () => {
    const { service, inputs } = createService();
    await expect(
      service.calculate({
        ...inputs,
        pipeline: {
          ...inputs.pipeline,
          config: { components: { skill_exact: 1 } },
        },
      } as HybridApplicationMatchingInputs),
    ).rejects.toThrow('unsupported formula version');
  });

  it('degrades to deterministic scoring when embeddings are explicitly disabled', async () => {
    const { service, inputs } = createService({
      semanticError: new AiClientError('EMBEDDINGS_DISABLED', 'disabled'),
    });
    const result = await service.calculate(inputs);

    expect(result.overall).toMatchObject({ score: 70, status: 'PARTIAL' });
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: null,
          weight: '0',
          weightedScore: null,
          details: expect.objectContaining({
            status: 'UNAVAILABLE',
            unavailable: { code: 'EMBEDDINGS_DISABLED', message: 'disabled' },
          }),
        }),
      ]),
    );
  });
  it('does not downgrade invalid semantic responses into a successful hybrid run', async () => {
    const { service, inputs } = createService({
      semanticError: new AiClientError(
        'AI_INVALID_RESPONSE',
        'invalid semantic response',
      ),
    });
    await expect(service.calculate(inputs)).rejects.toThrow(
      'invalid semantic response',
    );
  });
  it('propagates transient semantic outages instead of publishing a degraded score', async () => {
    for (const code of ['AI_TIMEOUT', 'AI_UNAVAILABLE']) {
      const { service, inputs } = createService({
        semanticError: new AiClientError(code, 'transient'),
      });
      await expect(service.calculate(inputs)).rejects.toMatchObject({ code });
    }
  });
  it('returns baseline evidence when embeddings are disabled', async () => {
    const { service, inputs } = createService({
      semanticError: new AiClientError('EMBEDDINGS_DISABLED', 'disabled'),
    });
    const result = await service.calculate(inputs);
    expect(result.persistence).toMatchObject({
      overallScore: 70,
      skillResults: baseline.skillResults.persistence,
      components: expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: null,
          weight: '0',
        }),
      ]),
    });
  });

  it('rejects mixed parse snapshots rather than publishing evidence from another parse', async () => {
    const { service, inputs } = createService({
      semantic: { ...semantic, resumeParseRunId: 99n },
    });
    await expect(service.calculate(inputs)).rejects.toThrow(
      'Hybrid matching inputs changed while the run was being calculated',
    );
  });

  it('returns every component and semantic evidence using the exact supplied inactive dependencies', async () => {
    const { service, inputs, baselineCalculate, semanticCalculate } =
      createService();
    const result = await service.calculate(inputs);
    expect(baselineCalculate).toHaveBeenCalledWith({
      ...inputs,
      pipeline: inputs.baselinePipeline,
    });
    expect(semanticCalculate).toHaveBeenCalledWith(
      { ...inputs, pipeline: inputs.semanticPipeline },
      undefined,
    );
    expect(result.persistence).toMatchObject({
      overallScore: 70.3,
      components: expect.arrayContaining(
        ['SKILL_EXACT', 'SKILL_SEMANTIC', 'EXPERIENCE', 'EDUCATION'].map(
          (componentCode) => expect.objectContaining({ componentCode }),
        ),
      ),
      skillResults: expect.arrayContaining([
        expect.objectContaining({
          jobVersionSkillId: 13n,
          similarityScore: 0.72,
        }),
      ]),
    });
  });
});
