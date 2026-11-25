import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../../generated/prisma/client';
import type { RecruiterApplicationListRecord } from '../repositories/applications.repository';
import { toRecruiterApplicationListItemResponse } from './recruiter-application-response.mapper';

const NOW = new Date('2026-09-12T00:00:00.000Z');

function record(
  overrides: Partial<RecruiterApplicationListRecord> = {},
): RecruiterApplicationListRecord {
  return {
    id: 1n,
    publicId: 'Applicat0001',
    jobId: 2n,
    jobVersionId: 3n,
    candidateProfileId: 4n,
    resumeVersionId: 5n,
    currentStageId: 6n,
    source: 'DIRECT',
    coverLetter: null,
    appliedAt: NOW,
    withdrawnAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    currentMatchRunId: 7n,
    resumeParseRunId: 11n,
    resumeParseRun: { id: 11n, createdAt: NOW },
    latestProfiledParseRun: null,
    job: {
      publicId: 'Job000000001',
      company: { publicId: 'Company00001', name: 'Acme Corp' },
    },
    viewedAt: null,
    stageEnteredAt: NOW.toISOString(),
    nextInterview: null,
    candidateProfile: {
      id: 4n,
      publicId: 'Candidate001',
      userId: 8n,
      fullName: 'An Nguyen',
      phone: null,
      headline: 'Backend Engineer',
      summary: null,
      city: 'Ho Chi Minh City',
      region: null,
      countryCode: 'VN',
      timezone: 'Asia/Ho_Chi_Minh',
      experienceMonthsDeclared: 36,
      portfolioUrl: null,
      githubUrl: null,
      linkedinUrl: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    resumeVersion: {
      id: 5n,
      publicId: 'Version000001',
      resumeId: 9n,
      versionNo: 1,
      fileObjectId: 10n,
      createdByUserId: 8n,
      createdAt: NOW,
      resume: {
        id: 9n,
        publicId: 'Resume000001',
        candidateProfileId: 4n,
        name: 'Backend CV',
        isDefault: true,
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        currentVersionId: 5n,
      },
    },
    currentStage: {
      id: 6n,
      publicId: 'Stage0000001',
      companyId: null,
      code: 'APPLIED',
      name: 'Applied',
      ordinal: 10,
      isTerminal: false,
      terminalOutcome: null,
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    jobVersion: {
      id: 3n,
      publicId: 'JobVer000001',
      jobId: 2n,
      versionNo: 1,
      versionStatus: 'PUBLISHED',
      title: 'Backend Engineer',
      summary: null,
      description: 'Build APIs',
      responsibilities: null,
      requirements: [],
      benefits: [],
      employmentType: null,
      workplaceType: null,
      experienceMinMonths: null,
      experienceMaxMonths: null,
      educationMinDegree: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      applicationDeadline: null,
      createdByUserId: 12n,
      publishedAt: NOW,
      createdAt: NOW,
    },
    currentMatchRun: {
      id: 7n,
      publicId: 'MatchRun0001',
      status: 'SUCCEEDED',
      overallScore: new Prisma.Decimal('91.25'),
      resumeParseRunId: 11n,
      jobVersionId: 3n,
      completedAt: NOW,
      pipelineVersion: {
        code: 'matching-hybrid-v3',
        semanticVersion: '3.0.0',
        isActive: true,
      },
      components: [
        { componentCode: 'SKILL_SEMANTIC', details: { status: 'SCORED' } },
      ],
      skillResults: [
        { status: 'MATCHED', jobVersionSkill: { isRequired: true } },
        { status: 'PARTIAL', jobVersionSkill: { isRequired: true } },
        { status: 'MISSING', jobVersionSkill: { isRequired: true } },
        { status: 'MATCHED', jobVersionSkill: { isRequired: false } },
      ],
    },
    ...overrides,
  } as RecruiterApplicationListRecord;
}

describe('toRecruiterApplicationListItemResponse', () => {
  it('exposes a rankable current Hybrid score for the pinned parse snapshot', () => {
    const response = toRecruiterApplicationListItemResponse(record());
    expect(response.ranking).toEqual({
      rankable: true,
      score: 91.25,
      matchRunId: 'MatchRun0001',
      pipelineCode: 'matching-hybrid-v3',
      pipelineVersion: '3.0.0',
      completedAt: NOW,
      warnings: [],
      evidenceSummary: {
        requiredSkills: {
          matched: 1,
          partial: 1,
          missing: 1,
          unknown: 0,
          total: 3,
        },
      },
    });
  });

  it('exposes the shared CV analysis state of the submitted resume version', () => {
    expect(
      toRecruiterApplicationListItemResponse(record()).resumeAnalysis,
    ).toEqual({
      status: 'NOT_STARTED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable: false,
      progress: null,
    });
    const failed = record({
      latestParseRun: {
        id: 11n,
        resumeVersionId: 4n,
        status: 'FAILED',
        createdAt: NOW,
        startedAt: null,
        profiles: [],
      },
    });
    expect(
      toRecruiterApplicationListItemResponse(failed).resumeAnalysis,
    ).toEqual({
      status: 'FAILED',
      canRetry: true,
      profileAvailable: false,
      newerAnalysisAvailable: false,
      progress: null,
    });
  });

  it('keeps the score on the pinned snapshot while a newer analysis is only offered', () => {
    const value = record({
      latestProfiledParseRun: {
        id: 20n,
        createdAt: new Date(NOW.getTime() + 86_400_000),
      },
    });
    const response = toRecruiterApplicationListItemResponse(value);
    expect(response.resumeAnalysis.newerAnalysisAvailable).toBe(true);
    expect(response.ranking).toMatchObject({
      rankable: true,
      score: 91.25,
      warnings: [],
    });
  });

  it('marks an application without a pinned snapshot unrankable', () => {
    const value = record({ resumeParseRunId: null, resumeParseRun: null });
    expect(toRecruiterApplicationListItemResponse(value).ranking).toMatchObject(
      {
        rankable: false,
        warnings: ['STALE_RESUME_PARSE'],
      },
    );
  });

  it('marks stale immutable matching inputs unrankable', () => {
    const staleResume = record();
    staleResume.currentMatchRun!.resumeParseRunId = 99n;
    expect(
      toRecruiterApplicationListItemResponse(staleResume).ranking,
    ).toMatchObject({
      rankable: false,
      score: null,
      warnings: ['STALE_RESUME_PARSE'],
      evidenceSummary: null,
    });

    const staleJob = record();
    staleJob.currentMatchRun!.jobVersionId = 99n;
    expect(
      toRecruiterApplicationListItemResponse(staleJob).ranking,
    ).toMatchObject({
      rankable: false,
      score: null,
      warnings: ['STALE_JOB_VERSION'],
      evidenceSummary: null,
    });
  });

  it('keeps degraded Hybrid V2 results rankable but surfaces unavailable components', () => {
    const value = record();
    value.currentMatchRun!.components = [
      { componentCode: 'SKILL_SEMANTIC', details: { status: 'UNAVAILABLE' } },
    ];
    const response = toRecruiterApplicationListItemResponse(value);
    expect(response.ranking).toMatchObject({
      rankable: true,
      score: 91.25,
      warnings: ['COMPONENT_UNAVAILABLE'],
    });
  });

  it('hides scores and evidence from an inactive matching pipeline', () => {
    const value = record();
    value.currentMatchRun!.pipelineVersion.isActive = false;
    expect(toRecruiterApplicationListItemResponse(value).ranking).toMatchObject(
      {
        rankable: false,
        score: null,
        evidenceSummary: null,
        warnings: ['INCOMPATIBLE_PIPELINE'],
      },
    );
  });

  it('does not rank baseline or missing current results', () => {
    const baseline = record();
    baseline.currentMatchRun!.pipelineVersion.code = 'matching-baseline-v1';
    expect(
      toRecruiterApplicationListItemResponse(baseline).ranking,
    ).toMatchObject({
      rankable: false,
      score: null,
      warnings: ['INCOMPATIBLE_PIPELINE'],
    });
    expect(
      toRecruiterApplicationListItemResponse(record({ currentMatchRun: null }))
        .ranking,
    ).toMatchObject({
      rankable: false,
      score: null,
      warnings: ['NO_MATCH_RESULT'],
    });
  });
});
