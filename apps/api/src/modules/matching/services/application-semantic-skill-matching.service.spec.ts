import type { EmbeddingProfileIdentity } from '@hiresense/types';
import { InternalServerErrorException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { EmbeddingPersistenceService } from '../../../infrastructure/embeddings/embedding-persistence.service';
import { ResumeParseRunsRepository } from '../../resume-parsing/repositories/resume-parse-runs.repository';
import { ApplicationMatchRunsRepository } from '../repositories/application-match-runs.repository';
import { MatchingRepository } from '../repositories/matching.repository';
import { BaselineSkillMatchingService } from './baseline-skill-matching.service';
import { ApplicationSemanticSkillMatchingService } from './application-semantic-skill-matching.service';
import {
  JobSkillRequirementsService,
  type JobSkillRequirementSnapshot,
} from './job-skill-requirements.service';

const application = {
  id: '0198c8e8-0000-7000-8000-000000000001',
  jobVersionId: '0198c8e8-0000-7000-8000-000000000002',
  resumeVersionId: '0198c8e8-0000-7000-8000-000000000003',
};

const bgeM3Revision = 'e1f456861c4ba62db1cf7fc31093d04e66b5040f';

const pipeline = {
  id: '0198c8e8-0000-7000-8000-000000000004',
  code: 'matching-semantic-v1.1',
  config: {
    component: 'SKILL_SEMANTIC',
    matchedThreshold: 0.7,
    partialThreshold: 0.6,
    embeddingProfile: {
      provider: 'sentence-transformers',
      model: 'BAAI/bge-m3',
      revision: bgeM3Revision,
      outputDimension: 1024,
      normalized: true,
    },
  },
};

const requirements: JobSkillRequirementSnapshot = {
  jobVersionId: application.jobVersionId,
  jobId: '0198c8e8-0000-7000-8000-000000000005',
  versionNo: 1,
  versionStatus: 'PUBLISHED',
  experienceMinMonths: null,
  experienceMaxMonths: null,
  educationMinDegree: null,
  skills: [
    {
      jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000010',
      skillId: '0198c8e8-0000-7000-8000-000000000011',
      name: 'TypeScript',
      normalizedName: 'typescript',
      importance: 5,
      isRequired: true,
      weight: '1',
      minExperienceMonths: null,
    },
    {
      jobVersionSkillId: '0198c8e8-0000-7000-8000-000000000012',
      skillId: '0198c8e8-0000-7000-8000-000000000013',
      name: 'Financial analysis',
      normalizedName: 'financial analysis',
      importance: 4,
      isRequired: true,
      weight: '2',
      minExperienceMonths: null,
    },
  ],
};

const parseRun = {
  id: '0198c8e8-0000-7000-8000-000000000020',
  rawOutput: {
    intelligence: {
      version: '2',
      sections: [],
      experiences: [
        {
          companyName: 'Finance Co',
          jobTitle: 'Analyst',
          startDate: '2024-01-01',
          endDate: '2025-01-01',
          isCurrent: false,
          description: 'Prepared monthly reports',
          responsibilities: ['Phân tích báo cáo tài chính'],
          rawDateRange: '01/2024 - 01/2025',
          experienceMonths: 12,
          ordinal: 0,
          confidence: 1,
        },
      ],
      educations: [],
      experienceSummary: { summedMonths: 12, uniqueMonths: 12 },
    },
  },
  skills: [
    {
      id: '0198c8e8-0000-7000-8000-000000000021',
      skillId: '0198c8e8-0000-7000-8000-000000000011',
      evidenceText: 'TypeScript',
      skill: {
        id: '0198c8e8-0000-7000-8000-000000000011',
        name: 'TypeScript',
        normalizedName: 'typescript',
      },
    },
    {
      id: '0198c8e8-0000-7000-8000-000000000022',
      skillId: '0198c8e8-0000-7000-8000-000000000023',
      evidenceText: 'Phân tích tài chính',
      skill: {
        id: '0198c8e8-0000-7000-8000-000000000023',
        name: 'Financial reporting',
        normalizedName: 'financial reporting',
      },
    },
  ],
  experiences: [
    {
      id: '0198c8e8-0000-7000-8000-000000000024',
      description: 'Prepared monthly financial statements',
    },
  ],
  educations: [],
};

const embeddingProfile: EmbeddingProfileIdentity = {
  provider: 'sentence-transformers',
  model: 'BAAI/bge-m3',
  revision: bgeM3Revision,
  device: 'cuda',
  dtype: 'float16',
  outputDimension: 1024,
  maxLength: 8192,
  normalized: true,
  configHash: 'a'.repeat(64),
};

function createService(
  options: {
    config?: unknown;
    allExact?: boolean;
    profile?: EmbeddingProfileIdentity;
    similarity?: number;
  } = {},
) {
  const snapshot = options.allExact
    ? { ...requirements, skills: requirements.skills.slice(0, 1) }
    : requirements;
  const findApplicationSource = jest.fn(async () => application);
  const findActivePipelineByCodeAndType = jest.fn(async () => ({
    ...pipeline,
    config: options.config ?? pipeline.config,
  }));
  const findLatestSucceededByResumeVersionId = jest.fn(async () => parseRun);
  const getSnapshot = jest.fn(async () => snapshot);
  const getProfile = jest.fn(async () => options.profile ?? embeddingProfile);
  const ensure = jest.fn(
    async (_owner, units: Array<{ sourceKey: string }>, task: string) =>
      units.map((item, index) => ({
        id: `${task}-${index}`,
        identityHash: `${index}`.padStart(64, '0'),
        sourceKey: item.sourceKey,
        sourceHash: `${index + 1}`.padStart(64, '0'),
      })),
  );
  const findBestCosineMatches = jest.fn(async () => [
    {
      querySourceKey: `job-skill:${requirements.skills[1]!.jobVersionSkillId}`,
      documentSourceKey: `resume-skill:${parseRun.skills[1]!.id}`,
      similarity: options.similarity ?? 0.72,
    },
  ]);
  const createPending = jest.fn(async () => ({ id: 'semantic-run' }));
  const markProcessing = jest.fn(async () => true);
  const persistSucceeded = jest.fn(async () => undefined);
  const markFailed = jest.fn(async () => true);
  const findByIdWithResult = jest.fn(async () => ({
    id: 'semantic-run',
    status: 'SUCCEEDED',
  }));
  const service = new ApplicationSemanticSkillMatchingService(
    {
      findApplicationSource,
      findActivePipelineByCodeAndType,
    } as unknown as MatchingRepository,
    {
      findLatestSucceededByResumeVersionId,
    } as unknown as ResumeParseRunsRepository,
    { getSnapshot } as unknown as JobSkillRequirementsService,
    {
      createPending,
      markProcessing,
      persistSucceeded,
      markFailed,
      findByIdWithResult,
    } as unknown as ApplicationMatchRunsRepository,
    new BaselineSkillMatchingService(),
    {
      getProfile,
      ensure,
      findBestCosineMatches,
    } as unknown as EmbeddingPersistenceService,
  );
  return {
    service,
    getProfile,
    ensure,
    findBestCosineMatches,
    persistSucceeded,
    markFailed,
    findActivePipelineByCodeAndType,
  };
}

describe('ApplicationSemanticSkillMatchingService', () => {
  it('keeps exact matches independent and semantically evaluates only exact-missing skills', async () => {
    const { service, ensure, findBestCosineMatches } = createService();

    await expect(service.preview(application.id)).resolves.toMatchObject({
      semanticScore: 72,
      results: [
        {
          name: 'TypeScript',
          signal: 'EXACT',
          status: 'MATCHED',
          similarityScore: null,
          resumeSkillId: parseRun.skills[0]!.id,
        },
        {
          name: 'Financial analysis',
          signal: 'SEMANTIC',
          status: 'MATCHED',
          similarityScore: 0.72,
          normalizedScore: 72,
          resumeSkillId: parseRun.skills[1]!.id,
        },
      ],
    });
    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'JOB_VERSION' }),
      [
        expect.objectContaining({
          sourceKey: `job-skill:${requirements.skills[1]!.jobVersionSkillId}`,
          text: 'Financial analysis',
        }),
      ],
      'retrieval_query',
      embeddingProfile,
    );
    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'RESUME_PARSE_RUN' }),
      expect.arrayContaining([
        expect.objectContaining({
          sourceKey: `resume-skill:${parseRun.skills[1]!.id}`,
          granularity: 'SKILL',
        }),
        expect.objectContaining({
          sourceKey: `resume-experience:${parseRun.experiences[0]!.id}`,
          granularity: 'EXPERIENCE',
        }),
        expect.objectContaining({
          sourceKey: 'resume-responsibility:0:0',
          granularity: 'RESPONSIBILITY',
        }),
      ]),
      'retrieval_document',
      embeddingProfile,
    );
    expect(findBestCosineMatches).toHaveBeenCalledTimes(1);
  });

  it('skips semantic inference when every skill requirement is already exact-matched', async () => {
    const { service, getProfile } = createService({ allExact: true });

    await expect(service.preview(application.id)).resolves.toMatchObject({
      semanticScore: null,
      profile: null,
      results: [
        expect.objectContaining({ signal: 'EXACT', status: 'MATCHED' }),
      ],
    });
    expect(getProfile).not.toHaveBeenCalled();
  });

  it('persists semantic results as a detached run without a final overall score', async () => {
    const { service, persistSucceeded, markFailed } = createService();

    await expect(service.run(application.id)).resolves.toMatchObject({
      id: 'semantic-run',
      status: 'SUCCEEDED',
    });
    expect(persistSucceeded).toHaveBeenCalledWith(
      'semantic-run',
      application.id,
      null,
      [
        expect.objectContaining({
          componentCode: 'SKILL_SEMANTIC',
          rawScore: 72,
          weight: '1',
          details: expect.objectContaining({
            formulaVersion: 'skill-semantic-cosine-v1',
            exactFormulaVersion: 'skill-weighted-exact-v1',
            profile: expect.objectContaining({ model: 'BAAI/bge-m3' }),
          }),
        }),
      ],
      expect.arrayContaining([
        expect.objectContaining({
          jobVersionSkillId: requirements.skills[0]!.jobVersionSkillId,
          status: 'MATCHED',
          similarityScore: null,
        }),
        expect.objectContaining({
          jobVersionSkillId: requirements.skills[1]!.jobVersionSkillId,
          status: 'MATCHED',
          similarityScore: 0.72,
        }),
      ]),
      { makeCurrent: false },
    );
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('rejects invalid semantic thresholds before inference', async () => {
    const { service, getProfile } = createService({
      config: {
        ...pipeline.config,
        matchedThreshold: 0.6,
        partialThreshold: 0.7,
      },
    });

    await expect(service.preview(application.id)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(getProfile).not.toHaveBeenCalled();
  });

  it('rejects a runtime embedding model that does not match the calibrated pipeline', async () => {
    const profile = {
      ...embeddingProfile,
      model: 'jinaai/jina-embeddings-v3',
    };
    const { service } = createService({ profile });

    await expect(service.preview(application.id)).rejects.toThrow(
      'Semantic matching embedding profile does not match pipeline config',
    );
  });
});
