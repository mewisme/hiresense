import { describe, expect, it } from '@jest/globals';
import type {
  RecommendationAxisJudgment,
  RecommendationCitation,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationRequirementPriority,
  RecommendationRequirementStatus,
} from '@hiresense/types';
import {
  mapCvJobInsights,
  toCvJobInsightsView,
  toRecruiterCvJobInsightsView,
} from './cv-job-insights.mapper';

const cv = (quote: string, unitId = 'r1'): RecommendationCitation => ({
  source: 'RESUME',
  unitId,
  quote,
});
const jd = (quote: string, unitId = 'j1'): RecommendationCitation => ({
  source: 'JOB',
  unitId,
  quote,
});
const axis = (
  status: RecommendationAxisJudgment['status'],
  citations: RecommendationCitation[] = [],
): RecommendationAxisJudgment => ({ status, citations });

interface Req {
  id: string;
  text: string;
  priority: RecommendationRequirementPriority;
  status: RecommendationRequirementStatus;
  citations?: RecommendationCitation[];
}

function build(
  requirements: Req[],
  overrides: Partial<RecommendationPairAssessmentResponse> = {},
  coverage = { omitted: 0, trimmed: false },
) {
  const request = {
    version: '1',
    resumeParseRunId: 'Parse0000001',
    jobVersionId: 'JobVersion001',
    inputHash: 'a'.repeat(64),
    resumeEvidence: [{ id: 'r1' }],
    jobEvidence: [{ id: 'j1' }],
    requirements: requirements.map((entry, index) => ({
      id: entry.id,
      kind: 'SKILL',
      text: entry.text,
      priority: entry.priority,
      jobUnitId: `j${index + 1}`,
    })),
    sourceCoverage: {
      totalResumeUnits: coverage.trimmed ? 5 : 1,
      totalJobUnits: 1,
      totalRequirements: requirements.length,
    },
  } as unknown as RecommendationPairAssessmentRequest;
  const assessment = {
    version: '1',
    resumeParseRunId: 'Parse0000001',
    jobVersionId: 'JobVersion001',
    inputHash: 'a'.repeat(64),
    profile: { model: 'secret-model' },
    role: axis('UNRELATED'),
    responsibilities: axis('UNKNOWN'),
    domain: axis('UNKNOWN'),
    requirements: requirements.map((entry) => ({
      requirementId: entry.id,
      status: entry.status,
      citations: entry.citations ?? [],
    })),
    context: {
      omittedResumeUnits: coverage.omitted,
      omittedJobUnits: 0,
      omittedRequirements: 0,
      selectedResumeUnitIds: ['r1'],
      selectedJobUnitIds: ['j1'],
      selectedRequirementIds: requirements.map((entry) => entry.id),
    },
    warnings: [],
    ...overrides,
  } as unknown as RecommendationPairAssessmentResponse;
  return { request, assessment };
}

describe('mapCvJobInsights', () => {
  it('keeps individually supported facts even when the pair is otherwise unrelated', () => {
    const { request, assessment } = build([
      {
        id: 'q1',
        text: 'AWS certification',
        priority: 'REQUIRED',
        status: 'SUPPORTED',
        citations: [cv('AWS Certified Developer'), jd('AWS certification')],
      },
    ]);
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    expect(content.strengths).toEqual([
      {
        code: 'REQUIREMENT_SUPPORTED',
        target: {
          kind: 'REQUIREMENT',
          text: 'AWS certification',
          priority: 'REQUIRED',
        },
        citations: [
          { source: 'RESUME', quote: 'AWS Certified Developer' },
          { source: 'JOB', quote: 'AWS certification' },
        ],
      },
    ]);
    expect(content.notices).toEqual(['REFERENCE_ONLY']);
  });

  it('files transferable work under related strengths, never direct ones', () => {
    const { request, assessment } = build([], {
      role: axis('TRANSFERABLE', [cv('Built Vue dashboards'), jd('React UI')]),
      responsibilities: axis('DIRECT', [
        cv('Led UI delivery'),
        jd('Deliver UI'),
      ]),
    });
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    expect(content.strengths.map((item) => item.code)).toEqual(['DIRECT_WORK']);
    expect(content.relatedStrengths.map((item) => item.code)).toEqual([
      'TRANSFERABLE_WORK',
    ]);
    expect(content.relatedStrengths[0]?.target).toEqual({
      kind: 'AXIS',
      axis: 'role',
    });
  });

  it('never turns partial into supported and shows it once per list', () => {
    const { request, assessment } = build([
      {
        id: 'q1',
        text: 'Kubernetes',
        priority: 'REQUIRED',
        status: 'PARTIAL',
        citations: [cv('Docker in production'), jd('Kubernetes')],
      },
    ]);
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    expect(content.strengths).toEqual([]);
    expect(content.relatedStrengths.map((item) => item.code)).toEqual([
      'REQUIREMENT_PARTIAL',
    ]);
    expect(content.clarifications.map((item) => item.code)).toEqual([
      'REQUIREMENT_PARTIAL',
    ]);
    expect(content.notices).not.toContain('SOURCE_LIMITED');
  });

  it('requires both a CV and a JD quote for any positive claim', () => {
    const { request, assessment } = build(
      [
        {
          id: 'q1',
          text: 'SQL',
          priority: 'REQUIRED',
          status: 'SUPPORTED',
          citations: [jd('SQL')],
        },
      ],
      { role: axis('DIRECT', [cv('Engineer')]) },
    );
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    expect(content.strengths).toEqual([]);
    expect(content.notices).toContain('NO_SUPPORTED_STRENGTHS');
  });

  it('keeps gaps honest: not evidenced is not "absent", conflicts are never softened', () => {
    const { request, assessment } = build([
      {
        id: 'q1',
        text: 'Docker',
        priority: 'PREFERRED',
        status: 'NOT_EVIDENCED',
      },
      { id: 'q2', text: 'Go', priority: 'PREFERRED', status: 'CONTRADICTED' },
      { id: 'q3', text: 'Linux', priority: 'REQUIRED', status: 'UNKNOWN' },
      {
        id: 'q4',
        text: 'Python',
        priority: 'REQUIRED',
        status: 'NOT_EVIDENCED',
      },
    ]);
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    expect(
      content.clarifications.map((item) => [
        item.code,
        item.target.kind === 'REQUIREMENT' ? item.target.text : null,
      ]),
    ).toEqual([
      // REQUIRED first (NOT_EVIDENCED before UNKNOWN), then PREFERRED by severity.
      ['NOT_SHOWN', 'Python'],
      ['INSUFFICIENT_CONTEXT', 'Linux'],
      ['VERIFY_CONFLICT', 'Go'],
    ]);
  });

  it('caps by audience and gives the recruiter the full judged requirement list', () => {
    const many: Req[] = Array.from({ length: 8 }, (_, index) => ({
      id: `q${index}`,
      text: `Requirement ${index}`,
      priority: 'REQUIRED' as const,
      status: 'SUPPORTED' as const,
      citations: [cv(`cv ${index}`), jd(`jd ${index}`)],
    }));
    const { request, assessment } = build(many);
    const candidate = mapCvJobInsights(assessment, request, 'CANDIDATE');
    const recruiter = mapCvJobInsights(assessment, request, 'RECRUITER');
    expect(candidate.strengths).toHaveLength(3);
    expect(candidate.requirements).toEqual([]);
    expect(recruiter.strengths).toHaveLength(5);
    expect(recruiter.requirements).toHaveLength(8);
    expect(recruiter.requirements[0]).toMatchObject({
      status: 'SUPPORTED',
      priority: 'REQUIRED',
    });
  });

  it('marks limited coverage only from omitted or trimmed sources', () => {
    const complete = build([]);
    expect(
      mapCvJobInsights(complete.assessment, complete.request, 'CANDIDATE')
        .coverage,
    ).toBe('COMPLETE');
    const omitted = build([], {}, { omitted: 2, trimmed: false });
    const limited = mapCvJobInsights(
      omitted.assessment,
      omitted.request,
      'CANDIDATE',
    );
    expect(limited.coverage).toBe('LIMITED');
    expect(limited.notices).toContain('SOURCE_LIMITED');
    const trimmed = build([], {}, { omitted: 0, trimmed: true });
    expect(
      mapCvJobInsights(trimmed.assessment, trimmed.request, 'CANDIDATE')
        .coverage,
    ).toBe('LIMITED');
  });
});

describe('cv job insights views', () => {
  it('exposes only quotes and fixed codes: no unit ids, hashes, profile or relevance', () => {
    const { request, assessment } = build([
      {
        id: 'q1',
        text: 'Deploy ML models',
        priority: 'REQUIRED',
        status: 'SUPPORTED',
        // Source text may legitimately contain words like model/pipeline.
        citations: [
          cv('Owned the model deployment pipeline', 'secretUnit1'),
          jd('Deploy ML models', 'secretUnit2'),
        ],
      },
    ]);
    const content = mapCvJobInsights(assessment, request, 'CANDIDATE');
    const view = toCvJobInsightsView({
      status: 'SUCCEEDED',
      jobVersionId: 'JobVersion001',
      resumeVersionId: 'ResumeVer0001',
      runPublicId: 'Assess000001',
      completedAt: new Date('2026-11-18T00:00:00.000Z'),
      content,
    });
    const json = JSON.stringify(view);
    expect(json).toContain('Owned the model deployment pipeline');
    for (const leaked of [
      'secretUnit',
      'secret-model',
      'inputHash',
      'relevance',
      'profile',
      'unitId',
      'score',
      'confidence',
    ])
      expect(json).not.toContain(leaked);
    expect(Object.keys(view).sort()).toEqual(
      [
        'canRetry',
        'clarifications',
        'completedAt',
        'coverage',
        'id',
        'jobVersionId',
        'notices',
        'relatedStrengths',
        'resumeVersionId',
        'status',
        'strengths',
      ].sort(),
    );
  });

  it('carries no content for non-success states and flags recruiter permissions', () => {
    const pending = toCvJobInsightsView({
      status: 'PENDING',
      jobVersionId: 'JobVersion001',
      resumeVersionId: 'ResumeVer0001',
      content: {
        strengths: [
          {
            code: 'DIRECT_WORK',
            target: { kind: 'AXIS', axis: 'role' },
            citations: [],
          },
        ],
        relatedStrengths: [],
        clarifications: [],
        coverage: 'LIMITED',
        notices: ['REFERENCE_ONLY'],
        requirements: [],
      },
    });
    expect(pending.strengths).toEqual([]);
    expect(pending.id).toBeNull();
    const reviewer = toRecruiterCvJobInsightsView({
      status: 'NOT_REQUESTED',
      jobVersionId: 'JobVersion001',
      resumeVersionId: 'ResumeVer0001',
      canRequest: false,
    });
    expect(reviewer).toMatchObject({ canRequest: false, requirements: [] });
  });
});
