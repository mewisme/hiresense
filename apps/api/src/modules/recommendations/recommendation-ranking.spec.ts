import { describe, expect, it } from '@jest/globals';
import type {
  RecommendationAxisJudgment,
  RecommendationPairAssessmentResponse,
} from '@hiresense/types';
import {
  classifyRecommendation,
  compareAssessedRecommendations,
  rankAssessedRecommendation,
} from './recommendation-ranking';

const axis = (
  status: RecommendationAxisJudgment['status'],
): RecommendationAxisJudgment => ({
  status,
  citations:
    status === 'UNKNOWN'
      ? []
      : [
          { source: 'RESUME', unitId: 'r', quote: 'resume evidence' },
          { source: 'JOB', unitId: 'j', quote: 'job evidence' },
        ],
});
function assessment(
  role: RecommendationAxisJudgment['status'],
  responsibilities = role,
): RecommendationPairAssessmentResponse {
  return {
    version: '1',
    resumeParseRunId: 'parse',
    jobVersionId: 'job',
    inputHash: 'a'.repeat(64),
    profile: {
      provider: 'test',
      model: 'test',
      revision: 'commit',
      device: 'cpu',
      dtype: 'float32',
      configHash: 'b'.repeat(64),
      promptVersion: 'recommendation-pair-v7',
      schemaVersion: '1',
      maxContextLength: 8192,
      maxNewTokens: 3072,
      temperature: 0,
    },
    role: axis(role),
    responsibilities: axis(responsibilities),
    domain: axis('UNKNOWN'),
    requirements: [],
    context: {
      omittedResumeUnits: 0,
      omittedJobUnits: 0,
      omittedRequirements: 0,
      selectedResumeUnitIds: ['r'],
      selectedJobUnitIds: ['j'],
      selectedRequirementIds: [],
    },
    warnings: [],
  };
}
function ranked(
  value: RecommendationPairAssessmentResponse,
  id = 1n,
  similarity = 0.5,
  required = new Set<string>(),
) {
  return rankAssessedRecommendation({
    jobVersionId: id,
    publishedAt: 1,
    retrievalSimilarity: similarity,
    assessment: value,
    requiredRequirementIds: required,
  });
}

describe('grounded recommendation ranking', () => {
  it.each([
    ['DIRECT', 'DIRECT', 'DIRECT_RELEVANCE'],
    ['DIRECT', 'TRANSFERABLE', 'ADJACENT_RELEVANCE'],
    ['TRANSFERABLE', 'DIRECT', 'ADJACENT_RELEVANCE'],
    ['DIRECT', 'UNRELATED', 'LOW_RELEVANCE'],
    ['UNRELATED', 'UNKNOWN', 'LOW_RELEVANCE'],
    ['UNKNOWN', 'DIRECT', 'INSUFFICIENT_EVIDENCE'],
    ['UNKNOWN', 'UNKNOWN', 'INSUFFICIENT_EVIDENCE'],
  ] as const)('classifies %s/%s as %s', (role, responsibilities, expected) => {
    expect(classifyRecommendation(assessment(role, responsibilities))).toBe(
      expected,
    );
  });
  it('does not turn unsupported positive or rejection judgments into evidence', () => {
    const value = assessment('DIRECT');
    value.role.citations = [];
    expect(classifyRecommendation(value)).toBe('INSUFFICIENT_EVIDENCE');
    value.role.status = 'UNRELATED';
    expect(classifyRecommendation(value)).toBe('INSUFFICIENT_EVIDENCE');
  });
  it('keeps direct relevance above adjacency despite required contradictions or higher cosine', () => {
    const direct = assessment('DIRECT');
    direct.requirements = [
      {
        requirementId: 'q',
        status: 'CONTRADICTED',
        citations: axis('DIRECT').citations,
      },
    ];
    expect(
      compareAssessedRecommendations(
        ranked(direct, 2n, 0.1, new Set(['q'])),
        ranked(assessment('TRANSFERABLE'), 1n, 0.99),
      ),
    ).toBeLessThan(0);
  });
  it('does not award absent requirements a positive score or let them rescue unrelated work', () => {
    expect(
      compareAssessedRecommendations(
        ranked(assessment('DIRECT'), 2n, 0.1),
        ranked(assessment('UNRELATED'), 1n, 1),
      ),
    ).toBeLessThan(0);
    const unknown = assessment('DIRECT');
    unknown.requirements = [
      { requirementId: 'q', status: 'UNKNOWN', citations: [] },
    ];
    expect(
      compareAssessedRecommendations(
        ranked(unknown),
        ranked(assessment('DIRECT')),
      ),
    ).toBe(0);
  });
  it('uses a transitive fixed key and stable ascending version IDs', () => {
    const values = [
      ranked(assessment('TRANSFERABLE'), 3n),
      ranked(assessment('DIRECT'), 2n),
      ranked(assessment('DIRECT'), 1n),
    ];
    expect(
      values
        .sort(compareAssessedRecommendations)
        .map((item) => item.jobVersionId),
    ).toEqual([1n, 2n, 3n]);
  });
});
