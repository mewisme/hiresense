import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../../generated/prisma/client';
import type { ApplicationMatchRunResult } from '../repositories/application-match-runs.repository';
import { toApplicationMatchRunResponse } from './application-match-run-response.mapper';

function matchRun(): ApplicationMatchRunResult {
  return {
    id: '0198c8e8-0000-7000-8000-000000000001',
    applicationId: '0198c8e8-0000-7000-8000-000000000002',
    resumeParseRunId: '0198c8e8-0000-7000-8000-000000000003',
    jobVersionId: '0198c8e8-0000-7000-8000-000000000004',
    pipelineVersionId: '0198c8e8-0000-7000-8000-000000000005',
    status: 'SUCCEEDED',
    overallScore: new Prisma.Decimal('85.29'),
    startedAt: new Date('2026-08-27T00:00:00.000Z'),
    completedAt: new Date('2026-08-27T00:00:01.000Z'),
    errorCode: null,
    errorMessage: null,
    createdAt: new Date('2026-08-27T00:00:00.000Z'),
    pipelineVersion: {
      id: '0198c8e8-0000-7000-8000-000000000005',
      code: 'matching-baseline-v1',
      pipelineType: 'MATCHING',
      semanticVersion: '1.0.0',
      codeRevision: null,
    },
    resumeParseRun: {
      id: '0198c8e8-0000-7000-8000-000000000003',
      pipelineVersionId: '0198c8e8-0000-7000-8000-000000000006',
      status: 'SUCCEEDED',
      detectedLanguage: 'en',
      rawOutput: {
        intelligence: {
          version: '2',
          sections: [
            {
              code: 'experience',
              title: 'EXPERIENCE',
              text: 'Backend Developer',
              evidence: [
                { text: 'Backend Developer', start: 11, end: 28, page: null },
              ],
            },
          ],
          experiences: [
            {
              companyName: 'Example Corp',
              jobTitle: 'Backend Developer',
              startDate: '2023-01-01',
              endDate: null,
              isCurrent: true,
              description: 'Built APIs.',
              responsibilities: ['Built APIs.'],
              rawDateRange: 'Jan 2023 - Present',
              experienceMonths: 44,
              ordinal: 0,
              confidence: 0.95,
            },
          ],
          educations: [],
          experienceSummary: { summedMonths: 44, uniqueMonths: 44 },
        },
      },
      startedAt: new Date('2026-08-26T23:59:00.000Z'),
      completedAt: new Date('2026-08-26T23:59:01.000Z'),
      createdAt: new Date('2026-08-26T23:59:00.000Z'),
    },
    components: [
      {
        id: '0198c8e8-0000-7000-8000-000000000007',
        matchRunId: '0198c8e8-0000-7000-8000-000000000001',
        componentCode: 'SKILL',
        rawScore: new Prisma.Decimal('100'),
        weight: new Prisma.Decimal('0.705882'),
        weightedScore: new Prisma.Decimal('70.588235'),
        details: { formulaVersion: 'skill-weighted-exact-v1' },
        createdAt: new Date('2026-08-27T00:00:01.000Z'),
      },
    ],
    skillResults: [
      {
        id: '0198c8e8-0000-7000-8000-000000000008',
        matchRunId: '0198c8e8-0000-7000-8000-000000000001',
        jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000009',
        resumeSkillId: '0198c8e8-0000-7000-8000-000000000010',
        status: 'MATCHED',
        similarityScore: new Prisma.Decimal('1'),
        evidenceText: 'TypeScript',
        createdAt: new Date('2026-08-27T00:00:01.000Z'),
        jobVersionSkill: {
          id: '0198c8e8-0000-7000-8000-000000000009',
          jobVersionId: '0198c8e8-0000-7000-8000-000000000004',
          skillId: '0198c8e8-0000-7000-8000-000000000011',
          importance: 5,
          isRequired: true,
          weight: new Prisma.Decimal('1'),
          minExperienceMonths: null,
          createdAt: new Date('2026-08-27T00:00:00.000Z'),
          skill: {
            id: '0198c8e8-0000-7000-8000-000000000011',
            name: 'TypeScript',
            normalizedName: 'typescript',
            category: 'PROGRAMMING_LANGUAGE',
            description: null,
            isActive: true,
            createdAt: new Date('2026-08-27T00:00:00.000Z'),
            updatedAt: new Date('2026-08-27T00:00:00.000Z'),
          },
        },
        resumeSkill: {
          id: '0198c8e8-0000-7000-8000-000000000010',
          parseRunId: '0198c8e8-0000-7000-8000-000000000003',
          skillId: '0198c8e8-0000-7000-8000-000000000011',
          confidence: new Prisma.Decimal('0.95'),
          evidenceText: 'TypeScript',
          createdAt: new Date('2026-08-27T00:00:00.000Z'),
          skill: {
            id: '0198c8e8-0000-7000-8000-000000000011',
            name: 'TypeScript',
            normalizedName: 'typescript',
            category: 'PROGRAMMING_LANGUAGE',
            description: null,
            isActive: true,
            createdAt: new Date('2026-08-27T00:00:00.000Z'),
            updatedAt: new Date('2026-08-27T00:00:00.000Z'),
          },
        },
      },
    ],
  };
}

describe('toApplicationMatchRunResponse', () => {
  it('serializes Decimal scores and exposes explainable component and skill details', () => {
    const response = toApplicationMatchRunResponse(matchRun());
    expect(response).toMatchObject({
      id: '0198c8e8-0000-7000-8000-000000000001',
      status: 'SUCCEEDED',
      overallScore: 85.29,
      pipeline: { code: 'matching-baseline-v1', pipelineType: 'MATCHING' },
      resumeParseRun: {
        intelligence: {
          experienceSummary: { summedMonths: 44, uniqueMonths: 44 },
          experiences: [
            {
              rawDateRange: 'Jan 2023 - Present',
              responsibilities: ['Built APIs.'],
            },
          ],
        },
      },
      components: [
        {
          code: 'SKILL',
          rawScore: 100,
          weight: 0.705882,
          weightedScore: 70.588235,
        },
      ],
      skills: [
        {
          status: 'MATCHED',
          similarityScore: 1,
          evidenceText: 'TypeScript',
          requirement: { name: 'TypeScript', isRequired: true, weight: '1' },
          resumeSkill: { name: 'TypeScript', confidence: '0.95' },
        },
      ],
    });
  });

  it('preserves null scores and unmatched resume skills', () => {
    const run = matchRun();
    run.overallScore = null;
    run.components[0].rawScore = null;
    run.components[0].weightedScore = null;
    run.skillResults[0].similarityScore = null;
    run.skillResults[0].resumeSkillId = null;
    run.skillResults[0].resumeSkill = null;
    const response = toApplicationMatchRunResponse(run, {
      includeDiagnostics: true,
    });
    expect(response.overallScore).toBeNull();
    expect(response.components[0]).toMatchObject({
      rawScore: null,
      weightedScore: null,
    });
    expect(response.skills[0]).toMatchObject({
      similarityScore: null,
      resumeSkill: null,
    });
  });

  it('preserves a legitimate zero overall score', () => {
    const run = matchRun();
    run.overallScore = new Prisma.Decimal('0');
    expect(toApplicationMatchRunResponse(run).overallScore).toBe(0);
  });

  it('exposes typed hybrid semantic attribution and model diagnostics', () => {
    const run = matchRun();
    run.pipelineVersion.code = 'matching-hybrid-v2';
    run.pipelineVersion.semanticVersion = '2.0.0';
    run.skillResults[0].similarityScore = new Prisma.Decimal('0.72');
    run.components = [
      {
        ...run.components[0],
        componentCode: 'SKILL_SEMANTIC',
        rawScore: new Prisma.Decimal('72'),
        weight: new Prisma.Decimal('0.15'),
        weightedScore: new Prisma.Decimal('10.8'),
        details: {
          formulaVersion: 'skill-semantic-cosine-v1',
          status: 'SCORED',
          configuredWeight: '0.15',
          effectiveWeight: '0.15',
          matchedThreshold: 0.7,
          partialThreshold: 0.6,
          evaluatedCount: 1,
          matchedCount: 1,
          partialCount: 0,
          unknownCount: 0,
          attribution: [
            {
              jobVersionSkillId: run.skillResults[0].jobVersionSkillId,
              status: 'MATCHED',
              requirementInputHash: 'a'.repeat(64),
              evidenceInputHash: 'b'.repeat(64),
            },
          ],
          sourceIdentity: {
            semanticProfile: {
              provider: 'sentence-transformers',
              model: 'BAAI/bge-m3',
              revision: 'revision-1',
              outputDimension: 1024,
              configHash: 'c'.repeat(64),
            },
          },
        },
      },
    ];

    const response = toApplicationMatchRunResponse(run, {
      includeDiagnostics: true,
    });
    expect(response.explainability).toMatchObject({
      kind: 'HYBRID',
      scoreMeaning: 'DECISION_SUPPORT_FIT',
      semanticModel: {
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'revision-1',
        outputDimension: 1024,
      },
      warnings: [],
    });
    expect(response.components[0]).toMatchObject({
      explanation: {
        status: 'SCORED',
        configuredWeight: 0.15,
        effectiveWeight: 0.15,
        semantic: {
          matchedThreshold: 0.7,
          partialThreshold: 0.6,
          evaluatedCount: 1,
          matchedCount: 1,
          partialCount: 0,
          unknownCount: 0,
        },
      },
    });
    expect(response.skills[0].signal).toBe('SEMANTIC');
  });

  it('omits raw matching diagnostics from the candidate-safe response', () => {
    const run = matchRun();
    run.pipelineVersion.code = 'matching-hybrid-v2';
    run.components[0].details = {
      status: 'SCORED',
      sourceIdentity: {
        semanticProfile: {
          provider: 'sentence-transformers',
          model: 'BAAI/bge-m3',
          revision: 'revision-1',
          outputDimension: 1024,
          configHash: 'c'.repeat(64),
        },
      },
    };

    const response = toApplicationMatchRunResponse(run);
    expect(response.explainability.semanticModel).toBeNull();
    expect(response.components[0].details).toBeNull();
    expect(response.components[0].explanation.status).toBe('SCORED');
  });

  it('omits malformed persisted resume intelligence', () => {
    const run = matchRun();
    run.resumeParseRun.rawOutput = {
      intelligence: { version: '2', sections: 'invalid' },
    };
    expect(
      toApplicationMatchRunResponse(run).resumeParseRun.intelligence,
    ).toBeNull();
  });
});
