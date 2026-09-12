import { describe, expect, it, jest } from '@jest/globals';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import { ApplicationMatchRunsRepository } from '../repositories/application-match-runs.repository';
import { MatchingRepository } from '../repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './application-semantic-skill-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';

const applicationId = '0198c8e8-0000-7000-8000-000000000001';
const jobVersionId = '0198c8e8-0000-7000-8000-000000000002';
const resumeVersionId = '0198c8e8-0000-7000-8000-000000000003';
const resumeParseRunId = '0198c8e8-0000-7000-8000-000000000004';

const pipeline = {
  id: '0198c8e8-0000-7000-8000-000000000005',
  code: 'matching-hybrid-v2',
  config: {
    formulaVersion: 'hybrid-weighted-components-v2',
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
  pipelineVersionId: '0198c8e8-0000-7000-8000-000000000006',
  pipelineCode: 'matching-baseline-v1',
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
        jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000010',
        resumeSkillId: '0198c8e8-0000-7000-8000-000000000012',
        status: 'MATCHED' as const,
        similarityScore: null,
        evidenceText: 'TypeScript',
      },
      {
        jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000013',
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
  pipelineVersionId: '0198c8e8-0000-7000-8000-000000000007',
  pipelineCode: 'matching-semantic-v1.1',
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
      jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000010',
      skillId: '0198c8e8-0000-7000-8000-000000000011',
      name: 'TypeScript',
      resumeSkillId: '0198c8e8-0000-7000-8000-000000000012',
      status: 'MATCHED' as const,
      signal: 'EXACT' as const,
      similarityScore: null,
      normalizedScore: null,
      evidenceText: 'TypeScript',
      requirementInputHash: null,
      evidenceInputHash: null,
    },
    {
      jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000013',
      skillId: '0198c8e8-0000-7000-8000-000000000014',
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
  const baselinePreview = jest.fn(async () => options.baseline ?? baseline);
  const semanticPreview = jest.fn(async () => {
    if (options.semanticError) throw options.semanticError;
    return options.semantic ?? semantic;
  });
  const findActivePipelineByCodeAndType = jest.fn(async () => pipeline);
  const createPending = jest.fn(async () => ({ id: 'hybrid-run' }));
  const markProcessing = jest.fn(async () => true);
  const persistSucceeded = jest.fn(async () => undefined);
  const markFailed = jest.fn(async () => true);
  const findByIdWithResult = jest.fn(async () => ({
    id: 'hybrid-run',
    status: 'SUCCEEDED',
  }));
  const service = new ApplicationHybridMatchingService(
    { findActivePipelineByCodeAndType } as unknown as MatchingRepository,
    {
      createPending,
      markProcessing,
      persistSucceeded,
      markFailed,
      findByIdWithResult,
    } as unknown as ApplicationMatchRunsRepository,
    {
      preview: baselinePreview,
    } as unknown as ApplicationBaselineMatchingService,
    {
      preview: semanticPreview,
    } as unknown as ApplicationSemanticSkillMatchingService,
    new BaselineOverallMatchingService(),
  );
  return {
    service,
    baselinePreview,
    semanticPreview,
    persistSucceeded,
    markFailed,
  };
}

describe('ApplicationHybridMatchingService', () => {
  it('combines exact, semantic, experience and education with configured weights', async () => {
    const { service } = createService();
    const result = await service.preview(applicationId);

    expect(result.overall).toMatchObject({
      formulaVersion: 'hybrid-weighted-components-v2',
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
                jobVersionSkillId: semantic.results[1]!.jobVersionSkillId,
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
    const { service } = createService({
      baseline: perfectBaseline,
      semantic: allExact,
    });
    const result = await service.preview(applicationId);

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

  it('degrades to deterministic scoring when the AI service is unavailable', async () => {
    const { service } = createService({
      semanticError: new AiClientError('AI_UNAVAILABLE', 'fetch failed'),
    });
    const result = await service.preview(applicationId);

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
            unavailable: { code: 'AI_UNAVAILABLE', message: 'fetch failed' },
          }),
        }),
      ]),
    );
  });

  it('persists baseline skill evidence when semantic scoring is temporarily unavailable', async () => {
    const { service, persistSucceeded, markFailed } = createService({
      semanticError: new AiClientError('AI_TIMEOUT', 'timed out'),
    });

    await expect(service.run(applicationId)).resolves.toMatchObject({
      id: 'hybrid-run',
      status: 'SUCCEEDED',
    });
    expect(persistSucceeded).toHaveBeenCalledWith(
      'hybrid-run',
      applicationId,
      70,
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: null,
          weight: '0',
        }),
      ]),
      baseline.skillResults.persistence,
    );
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('does not downgrade invalid semantic responses into a successful hybrid run', async () => {
    const { service } = createService({
      semanticError: new AiClientError(
        'AI_INVALID_RESPONSE',
        'invalid semantic response',
      ),
    });
    await expect(service.preview(applicationId)).rejects.toThrow(
      'invalid semantic response',
    );
  });

  it('fails the run instead of mixing different resume parse snapshots', async () => {
    const changedSemantic = {
      ...semantic,
      resumeParseRunId: '0198c8e8-0000-7000-8000-000000000099',
    };
    const { service, persistSucceeded, markFailed } = createService({
      semantic: changedSemantic,
    });

    await expect(service.run(applicationId)).rejects.toThrow(
      'Hybrid matching inputs changed while the run was being calculated',
    );
    expect(persistSucceeded).not.toHaveBeenCalled();
    expect(markFailed).toHaveBeenCalledWith(
      'hybrid-run',
      'HYBRID_MATCHING_FAILED',
      'Hybrid matching inputs changed while the run was being calculated',
    );
  });

  it('persists all components and makes the coherent hybrid run current', async () => {
    const { service, persistSucceeded, markFailed } = createService();
    await expect(service.run(applicationId)).resolves.toMatchObject({
      id: 'hybrid-run',
      status: 'SUCCEEDED',
    });
    expect(persistSucceeded).toHaveBeenCalledWith(
      'hybrid-run',
      applicationId,
      70.3,
      expect.arrayContaining([
        expect.objectContaining({ componentCode: 'SKILL_EXACT' }),
        expect.objectContaining({ componentCode: 'SKILL_SEMANTIC' }),
        expect.objectContaining({ componentCode: 'EXPERIENCE' }),
        expect.objectContaining({ componentCode: 'EDUCATION' }),
      ]),
      expect.arrayContaining([
        expect.objectContaining({
          jobVersionSkillId: semantic.results[1]!.jobVersionSkillId,
          similarityScore: 0.72,
        }),
      ]),
    );
    expect(markFailed).not.toHaveBeenCalled();
  });
});
