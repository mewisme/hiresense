import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { EmbeddingPersistenceService } from '../../infrastructure/embeddings/embedding-persistence.service';
import type { CandidatesService } from '../candidates/candidates.service';
import type { IndustriesRepository } from '../companies/repositories/industries.repository';
import type { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import type { JobsRepository } from '../jobs/repositories/jobs.repository';
import type { MatchingRepository } from '../matching/repositories/matching.repository';
import { BaselineEducationMatchingService } from '../matching/services/baseline-education-matching.service';
import { BaselineExperienceMatchingService } from '../matching/services/baseline-experience-matching.service';
import { BaselineOverallMatchingService } from '../matching/services/baseline-overall-matching.service';
import { BaselineSkillMatchingService } from '../matching/services/baseline-skill-matching.service';
import type { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import type { ResumeVersionsRepository } from '../resumes/repositories/resume-versions.repository';
import type { ResumesRepository } from '../resumes/repositories/resumes.repository';
import { CandidateJobRecommendationsService } from './candidate-job-recommendations.service';

const NOW = new Date('2026-09-13T00:00:00.000Z');

function version(overrides: Record<string, unknown> = {}) {
  return {
    id: 20n,
    publicId: 'Version00001',
    jobId: 10n,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    title: 'Backend Developer',
    summary: 'Build product APIs.',
    description:
      'Develop reliable backend services with TypeScript and PostgreSQL.',
    responsibilities: 'Build APIs and tests.',
    requirements: 'TypeScript and PostgreSQL.',
    benefits: null,
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: 12,
    experienceMaxMonths: 36,
    educationMinDegree: 'BACHELOR',
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    applicationDeadline: new Date('2026-10-01T00:00:00.000Z'),
    createdByUserId: 2n,
    publishedAt: NOW,
    createdAt: NOW,
    job: {
      id: 10n,
      publicId: 'Job000000001',
      companyId: 1n,
      createdByUserId: 2n,
      slug: 'backend-developer',
      status: 'PUBLISHED',
      currentPublishedVersionId: 20n,
      firstPublishedAt: NOW,
      closedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      company: {
        id: 1n,
        publicId: 'Company00001',
        name: 'Example Co',
        slug: 'example-co',
        description: null,
        websiteUrl: null,
        headquartersAddress: null,
        companySizeMin: null,
        companySizeMax: null,
        status: 'ACTIVE',
        createdByUserId: 2n,
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        industries: [],
      },
    },
    locations: [
      {
        id: 40n,
        jobVersionId: 20n,
        displayName: 'Ho Chi Minh City',
        city: 'Ho Chi Minh City',
        region: null,
        countryCode: 'VN',
        ordinal: 0,
        createdAt: NOW,
      },
    ],
    skills: [
      {
        id: 30n,
        publicId: 'JobSkill0001',
        jobVersionId: 20n,
        skillId: 31n,
        importance: 5,
        isRequired: true,
        weight: new Prisma.Decimal('1'),
        minExperienceMonths: null,
        createdAt: NOW,
        skill: {
          id: 31n,
          publicId: 'Skill0000001',
          categoryId: null,
          name: 'TypeScript',
          normalizedName: 'typescript',
          description: null,
          isActive: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
    ],
    ...overrides,
  };
}

function parseRun(overrides: Record<string, unknown> = {}) {
  return {
    id: 50n,
    publicId: 'ParseRun00001',
    resumeVersionId: 12n,
    pipelineVersionId: 60n,
    status: 'SUCCEEDED',
    rawText: null,
    rawOutput: null,
    detectedLanguage: 'en',
    warnings: [],
    startedAt: NOW,
    completedAt: NOW,
    errorCode: null,
    errorMessage: null,
    createdAt: NOW,
    pipelineVersion: {
      id: 60n,
      publicId: 'Pipeline00001',
      code: 'resume-parser-v1.2',
      pipelineType: 'RESUME_PARSER',
      semanticVersion: '1.2.0',
      config: {},
      isActive: true,
      createdAt: NOW,
    },
    resumeVersion: { publicId: 'ResumeVer001' },
    skills: [
      {
        id: 70n,
        parseRunId: 50n,
        skillId: 31n,
        confidence: new Prisma.Decimal('1'),
        evidenceText: 'Used TypeScript for API development.',
        createdAt: NOW,
        skill: {
          id: 31n,
          publicId: 'Skill0000001',
          categoryId: null,
          name: 'TypeScript',
          normalizedName: 'typescript',
          description: null,
          isActive: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
    ],
    experiences: [
      {
        id: 80n,
        parseRunId: 50n,
        companyName: 'Studio',
        jobTitle: 'Backend Developer',
        startDate: null,
        endDate: null,
        isCurrent: false,
        description: 'Built APIs.',
        experienceMonths: 24,
        ordinal: 0,
        confidence: new Prisma.Decimal('1'),
        createdAt: NOW,
      },
    ],
    educations: [
      {
        id: 90n,
        parseRunId: 50n,
        institutionName: 'University',
        degree: 'Bachelor of Science',
        fieldOfStudy: 'Computer Science',
        startDate: null,
        endDate: null,
        ordinal: 0,
        confidence: new Prisma.Decimal('1'),
        createdAt: NOW,
      },
    ],
    ...overrides,
  };
}

function createService(
  options: {
    semanticUnavailable?: boolean;
    latestRunId?: bigint;
    explicitResume?: boolean;
  } = {},
) {
  const resume = {
    id: 11n,
    publicId: 'Resume000001',
    candidateProfileId: 1n,
    name: 'Main CV',
    isDefault: true,
    currentVersionId: 12n,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
  const resumeVersion = {
    id: 12n,
    publicId: 'ResumeVer001',
    resumeId: 11n,
    versionNo: 2,
    fileObjectId: 1n,
    createdByUserId: 1n,
    createdAt: NOW,
  };
  const succeeded = parseRun();
  const getMyProfile = jest.fn(async () => ({
    id: 1n,
    publicId: 'Candidate001',
    userId: 1n,
    fullName: 'An Nguyen',
    updatedAt: NOW,
  }));
  const findDefaultActive = jest.fn(async () => resume);
  const findOwnedByPublicIdForCandidate = jest.fn(async () =>
    options.explicitResume ? { ...resumeVersion, resume } : null,
  );
  const findById = jest.fn(async () => resumeVersion);
  const findLatestByResumeVersionId = jest.fn(async () => ({
    ...succeeded,
    id: options.latestRunId ?? succeeded.id,
  }));
  const findLatestSucceededByResumeVersionId = jest.fn(async () => succeeded);
  const findPublicPublished = jest.fn(async () => [
    { id: 10n, currentPublishedVersionId: 20n },
  ]);
  const findCandidateRecommendationVersions = jest.fn(async () => [version()]);
  const countCandidateRecommendationVersions = jest.fn(async () => 1);
  const findAllActive = jest.fn(async () => [
    { publicId: 'Industry0001', name: 'Technology' },
  ]);
  const findActivePipelineByCodeAndType = jest.fn(async () => ({
    id: 100n,
    publicId: 'HybridPipe01',
    code: 'matching-hybrid-v2',
    pipelineType: 'MATCHING',
    semanticVersion: '2.0.0',
    config: {
      components: {
        skill_exact: 0.45,
        skill_semantic: 0.15,
        experience: 0.25,
        education: 0.15,
      },
    },
    isActive: true,
    createdAt: NOW,
  }));
  const getProfile = options.semanticUnavailable
    ? jest.fn(async () => {
        throw new AiClientError('AI_UNAVAILABLE', 'AI unavailable');
      })
    : jest.fn(async () => ({
        provider: 'sentence-transformers',
        model: 'BAAI/bge-m3',
        revision: 'main',
        device: 'cpu',
        dtype: 'float32',
        outputDimension: 1024,
        maxLength: 8192,
        normalized: true,
        configHash: 'a'.repeat(64),
      }));
  const ensure = jest.fn(async () => [
    {
      id: 201n,
      identityHash: 'b'.repeat(64),
      sourceKey: 'recommendation:resume-context',
      sourceHash: 'c'.repeat(64),
    },
  ]);
  const ensureMany = jest.fn(async () => [
    {
      id: 202n,
      identityHash: 'd'.repeat(64),
      sourceKey: 'recommendation:job-context',
      sourceHash: 'e'.repeat(64),
    },
  ]);
  const findCosineSimilaritiesForQuery = jest.fn(async () => [
    {
      documentId: 202n,
      documentSourceKey: 'recommendation:job-context',
      similarity: 0.82,
    },
  ]);

  const service = new CandidateJobRecommendationsService(
    { getMyProfile } as unknown as CandidatesService,
    { findDefaultActive } as unknown as ResumesRepository,
    {
      findOwnedByPublicIdForCandidate,
      findById,
    } as unknown as ResumeVersionsRepository,
    {
      findLatestByResumeVersionId,
      findLatestSucceededByResumeVersionId,
    } as unknown as ResumeParseRunsRepository,
    { findPublicPublished } as unknown as JobsRepository,
    {
      findCandidateRecommendationVersions,
      countCandidateRecommendationVersions,
    } as unknown as JobVersionsRepository,
    { findAllActive } as unknown as IndustriesRepository,
    { findActivePipelineByCodeAndType } as unknown as MatchingRepository,
    {
      getProfile,
      ensure,
      ensureMany,
      findCosineSimilaritiesForQuery,
    } as unknown as EmbeddingPersistenceService,
    new BaselineSkillMatchingService(),
    new BaselineExperienceMatchingService(),
    new BaselineEducationMatchingService(),
    new BaselineOverallMatchingService(),
  );
  return {
    service,
    mocks: {
      findCandidateRecommendationVersions,
      findOwnedByPublicIdForCandidate,
      getProfile,
      ensureMany,
    },
  };
}

describe('CandidateJobRecommendationsService', () => {
  it('uses the default resume and returns grounded hybrid recommendations', async () => {
    const { service, mocks } = createService();
    const result = await service.list(1n, { page: 1, limit: 20 });

    expect(result.source.resume).toMatchObject({
      id: 'Resume000001',
      isDefault: true,
    });
    expect(result.source.resumeVersion).toMatchObject({
      id: 'ResumeVer001',
      isCurrent: true,
    });
    expect(result.source.embeddingProfile).toMatchObject({
      model: 'BAAI/bge-m3',
      outputDimension: 1024,
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.recommendation.score).toBeGreaterThan(0);
    expect(
      result.items[0]?.recommendation.explanation.matchedRequiredSkills,
    ).toEqual([
      { name: 'TypeScript', evidence: 'Used TypeScript for API development.' },
    ]);
    expect(result.items[0]?.recommendation.meaning).toContain(
      'not a guarantee',
    );
    expect(mocks.ensureMany).toHaveBeenCalledTimes(1);
    expect(mocks.findCandidateRecommendationVersions).toHaveBeenCalledWith(
      [20n],
      expect.objectContaining({ candidateProfileId: 1n, take: 200 }),
    );
  });

  it('allows an explicit owned resume version and rejects a foreign one', async () => {
    const owned = createService({ explicitResume: true });
    await expect(
      owned.service.list(1n, {
        resumeVersionId: 'ResumeVer001',
        page: 1,
        limit: 20,
      }),
    ).resolves.toMatchObject({
      source: { resumeVersion: { id: 'ResumeVer001' } },
    });
    expect(owned.mocks.findOwnedByPublicIdForCandidate).toHaveBeenCalledWith(
      'ResumeVer001',
      1n,
    );

    const foreign = createService();
    await expect(
      foreign.service.list(1n, {
        resumeVersionId: 'ResumeVer999',
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks the recommendation source stale when a newer parse run is not the successful source', async () => {
    const { service } = createService({ latestRunId: 999n });
    const result = await service.list(1n, { page: 1, limit: 20 });
    expect(result.source.stale).toBe(true);
    expect(result.source.staleWarnings).toContain('RESUME_PARSE_NOT_LATEST');
  });

  it('degrades to structured matching when semantic inference is unavailable', async () => {
    const { service } = createService({ semanticUnavailable: true });
    const result = await service.list(1n, { page: 1, limit: 20 });
    expect(result.items[0]?.recommendation.score).toBeGreaterThan(0);
    expect(
      result.items[0]?.recommendation.explanation.semanticScore,
    ).toBeNull();
    expect(result.warnings).toContain('SEMANTIC_UNAVAILABLE');
    expect(result.items[0]?.recommendation.warnings).toContain(
      'SEMANTIC_UNAVAILABLE',
    );
  });

  it('requires a default resume when no explicit resume version is provided', async () => {
    const { service } = createService();
    Reflect.set(service, 'resumesRepository', {
      findDefaultActive: jest.fn(async () => null),
    });
    await expect(
      service.list(1n, { page: 1, limit: 20 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
