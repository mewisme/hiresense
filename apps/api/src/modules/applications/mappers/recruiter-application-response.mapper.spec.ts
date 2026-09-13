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
    job: { publicId: 'Job000000001' },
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
      parseRuns: [{ id: 11n, publicId: 'ParseRun00002' }],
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
      pipelineVersion: { code: 'matching-hybrid-v2', semanticVersion: '2.0.0' },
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
  it('exposes a rankable current Hybrid V2 score for the latest parse snapshot', () => {
    const response = toRecruiterApplicationListItemResponse(record());
    expect(response.ranking).toEqual({
      rankable: true,
      score: 91.25,
      matchRunId: 'MatchRun0001',
      pipelineCode: 'matching-hybrid-v2',
      pipelineVersion: '2.0.0',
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
