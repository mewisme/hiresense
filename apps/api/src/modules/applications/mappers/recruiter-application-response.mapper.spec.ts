import { describe, expect, it } from '@jest/globals';
import { Prisma } from '../../../generated/prisma/client';
import type { RecruiterApplicationListRecord } from '../repositories/applications.repository';
import { toRecruiterApplicationListItemResponse } from './recruiter-application-response.mapper';

const NOW = new Date('2026-09-12T00:00:00.000Z');

function record(
  overrides: Partial<RecruiterApplicationListRecord> = {},
): RecruiterApplicationListRecord {
  return {
    id: 'application-1',
    jobId: 'job-1',
    jobVersionId: 'job-version-1',
    candidateProfileId: 'candidate-1',
    resumeVersionId: 'resume-version-1',
    currentStageId: 'stage-1',
    source: 'DIRECT',
    coverLetter: null,
    appliedAt: NOW,
    withdrawnAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    currentMatchRunId: 'match-run-1',
    candidateProfile: {
      id: 'candidate-1',
      userId: 'user-1',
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
      id: 'resume-version-1',
      resumeId: 'resume-1',
      versionNo: 1,
      fileObjectId: 'file-1',
      createdByUserId: 'user-1',
      createdAt: NOW,
      resume: {
        id: 'resume-1',
        candidateProfileId: 'candidate-1',
        name: 'Backend CV',
        isDefault: true,
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        currentVersionId: 'resume-version-1',
      },
      parseRuns: [{ id: 'parse-run-2' }],
    },
    currentStage: {
      id: 'stage-1',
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
      id: 'job-version-1',
      jobId: 'job-1',
      versionNo: 1,
      versionStatus: 'PUBLISHED',
      title: 'Backend Engineer',
      summary: null,
      description: 'Build APIs',
      responsibilities: null,
      requirements: null,
      benefits: null,
      employmentType: null,
      workplaceType: null,
      experienceMinMonths: null,
      experienceMaxMonths: null,
      educationMinDegree: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      applicationDeadline: null,
      createdByUserId: 'recruiter-1',
      publishedAt: NOW,
      createdAt: NOW,
    },
    currentMatchRun: {
      id: 'match-run-1',
      status: 'SUCCEEDED',
      overallScore: new Prisma.Decimal('91.25'),
      resumeParseRunId: 'parse-run-2',
      jobVersionId: 'job-version-1',
      completedAt: NOW,
      pipelineVersion: { code: 'matching-hybrid-v2', semanticVersion: '2.0.0' },
      components: [
        { componentCode: 'SKILL_SEMANTIC', details: { status: 'SCORED' } },
      ],
    },
    ...overrides,
  } as RecruiterApplicationListRecord;
}

describe('toRecruiterApplicationListItemResponse', () => {
  it('exposes a rankable current Hybrid V2 score for the latest parse snapshot', () => {
    const response = toRecruiterApplicationListItemResponse(record());
    expect(response.ranking).toEqual({
      rankable: true,
      score: 91.25,
      matchRunId: 'match-run-1',
      pipelineCode: 'matching-hybrid-v2',
      pipelineVersion: '2.0.0',
      completedAt: NOW,
      warnings: [],
    });
  });

  it('marks a previous resume parse result stale and unrankable', () => {
    const value = record();
    value.currentMatchRun!.resumeParseRunId = 'parse-run-1';
    const response = toRecruiterApplicationListItemResponse(value);
    expect(response.ranking).toMatchObject({
      rankable: false,
      score: null,
      warnings: ['STALE_RESUME_PARSE'],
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
