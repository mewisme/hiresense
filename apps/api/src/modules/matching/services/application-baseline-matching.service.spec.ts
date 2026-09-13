import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ResumeParseRunsRepository } from '../../resume-parsing/repositories/resume-parse-runs.repository';
import { ApplicationMatchRunsRepository } from '../repositories/application-match-runs.repository';
import { MatchingRepository } from '../repositories/matching.repository';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { BaselineEducationMatchingService } from './baseline-education-matching.service';
import { BaselineExperienceMatchingService } from './baseline-experience-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';
import { BaselineSkillMatchingService } from './baseline-skill-matching.service';
import {
  JobSkillRequirementsService,
  type JobSkillRequirementSnapshot,
} from './job-skill-requirements.service';

interface MockApplicationSource {
  id: bigint;
  publicId: string;
  jobVersionId: bigint;
  resumeVersionId: bigint;
  jobVersion: { publicId: string };
  resumeVersion: { publicId: string };
}
interface MockParseRun {
  id: bigint;
  publicId: string;
  rawOutput?: unknown;
  skills: Array<{ id: bigint; skillId: bigint; evidenceText: string | null }>;
  experiences: Array<{ experienceMonths: number | null }>;
  educations: Array<{
    degree: string | null;
    fieldOfStudy?: string | null;
    institutionName?: string | null;
  }>;
}
interface MockPipeline {
  id: bigint;
  publicId: string;
  code: string;
  config: Record<string, unknown>;
}

function application(): MockApplicationSource {
  return {
    id: 1n,
    publicId: 'Applicat0001',
    jobVersionId: 2n,
    resumeVersionId: 3n,
    jobVersion: { publicId: 'JobVer000001' },
    resumeVersion: { publicId: 'Version000001' },
  };
}

function requirements(): JobSkillRequirementSnapshot {
  return {
    jobVersionId: 2n,
    jobId: 4n,
    versionNo: 1,
    versionStatus: 'PUBLISHED',
    experienceMinMonths: 24,
    experienceMaxMonths: 60,
    educationMinDegree: null,
    skills: [
      {
        jobVersionSkillId: 5n,
        skillId: 6n,
        name: 'TypeScript',
        normalizedName: 'typescript',
        importance: 5,
        isRequired: true,
        weight: '1',
        minExperienceMonths: null,
      },
    ],
  };
}

function parseRun(
  experienceMonths: number | null = 12,
  educations: MockParseRun['educations'] = [
    { degree: 'Bachelor of Science', fieldOfStudy: 'Computer Science' },
  ],
): MockParseRun {
  return {
    id: 7n,
    publicId: 'ParseRun00001',
    skills: [
      {
        id: 8n,
        skillId: 6n,
        evidenceText: 'TypeScript',
      },
    ],
    experiences: [{ experienceMonths }],
    educations,
  };
}

function pipeline(): MockPipeline {
  return {
    id: 9n,
    publicId: 'Pipeline0001',
    code: 'matching-baseline-v1',
    config: {
      phase: 'internship',
      components: { skill: 0.6, experience: 0.25, education: 0.15 },
    },
  };
}

function createService(
  options: {
    application?: MockApplicationSource | null;
    requirements?: JobSkillRequirementSnapshot | null;
    parseRun?: MockParseRun | null;
    pipeline?: MockPipeline | null;
    persistError?: Error;
  } = {},
) {
  const findApplicationSource =
    jest.fn<(applicationId: bigint) => Promise<MockApplicationSource | null>>();
  const findActivePipelineByCodeAndType =
    jest.fn<(code: string, type: string) => Promise<MockPipeline | null>>();
  const findLatestSucceededByResumeVersionId =
    jest.fn<(resumeVersionId: bigint) => Promise<MockParseRun | null>>();
  const getSnapshot =
    jest.fn<
      (jobVersionId: bigint) => Promise<JobSkillRequirementSnapshot | null>
    >();
  const createPending = jest.fn<() => Promise<{ id: bigint }>>();
  const markProcessing = jest.fn<() => Promise<boolean>>();
  const persistSucceeded = jest.fn<() => Promise<void>>();
  const markFailed = jest.fn<() => Promise<boolean>>();
  const findByIdWithResult =
    jest.fn<() => Promise<{ id: bigint; status: string } | null>>();
  findApplicationSource.mockImplementation(async () =>
    options.application === undefined ? application() : options.application,
  );
  findActivePipelineByCodeAndType.mockImplementation(async () =>
    options.pipeline === undefined ? pipeline() : options.pipeline,
  );
  findLatestSucceededByResumeVersionId.mockImplementation(async () =>
    options.parseRun === undefined ? parseRun() : options.parseRun,
  );
  getSnapshot.mockImplementation(async () =>
    options.requirements === undefined ? requirements() : options.requirements,
  );
  createPending.mockImplementation(async () => ({
    id: 10n,
  }));
  markProcessing.mockImplementation(async () => true);
  persistSucceeded.mockImplementation(async () => {
    if (options.persistError) throw options.persistError;
  });
  markFailed.mockImplementation(async () => true);
  findByIdWithResult.mockImplementation(async () => ({
    id: 10n,
    status: 'SUCCEEDED',
  }));

  const service = new ApplicationBaselineMatchingService(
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
    new BaselineExperienceMatchingService(),
    new BaselineEducationMatchingService(),
    new BaselineOverallMatchingService(),
  );
  return {
    service,
    findApplicationSource,
    findActivePipelineByCodeAndType,
    findLatestSucceededByResumeVersionId,
    getSnapshot,
    createPending,
    markProcessing,
    persistSucceeded,
    markFailed,
    findByIdWithResult,
  };
}

describe('ApplicationBaselineMatchingService', () => {
  it('calculates skill, experience, education and overall score from the exact application snapshot', async () => {
    const {
      service,
      findActivePipelineByCodeAndType,
      findLatestSucceededByResumeVersionId,
      getSnapshot,
    } = createService();
    await expect(service.preview(1n)).resolves.toMatchObject({
      applicationId: 1n,
      jobVersionId: 2n,
      resumeVersionId: 3n,
      resumeParseRunId: 7n,
      pipelineVersionId: 9n,
      pipelineCode: 'matching-baseline-v1',
      skillScore: { score: 100 },
      skillResults: {
        matched: [
          expect.objectContaining({
            name: 'TypeScript',
            status: 'MATCHED',
            resumeSkillId: 8n,
            similarityScore: 1,
            evidenceText: 'TypeScript',
          }),
        ],
        missing: [],
        persistence: [
          {
            jobVersionSkillId: 5n,
            resumeSkillId: 8n,
            status: 'MATCHED',
            similarityScore: 1,
            evidenceText: 'TypeScript',
          },
        ],
      },
      experienceScore: {
        score: 50,
        status: 'PARTIAL',
        knownExperienceMonths: 12,
        experienceMonthsSource: 'ENTRY_SUM',
      },
      educationScore: {
        score: 100,
        status: 'NOT_REQUIRED',
        highestDegree: 'BACHELOR',
      },
      overallScore: {
        score: 87.5,
        status: 'COMPLETE',
        scoredWeightTotal: '1',
      },
    });
    expect(getSnapshot).toHaveBeenCalledWith(2n);
    expect(findLatestSucceededByResumeVersionId).toHaveBeenCalledWith(3n);
    expect(findActivePipelineByCodeAndType).toHaveBeenCalledWith(
      'matching-baseline-v1',
      'MATCHING',
    );
  });

  it('uses V2 unique experience months when employment periods overlap', async () => {
    const overlapping = parseRun();
    overlapping.experiences = [
      { experienceMonths: 24 },
      { experienceMonths: 24 },
    ];
    overlapping.rawOutput = {
      intelligence: {
        version: '2',
        experienceSummary: { summedMonths: 48, uniqueMonths: 30 },
      },
    };
    const { service } = createService({
      requirements: { ...requirements(), experienceMinMonths: 36 },
      parseRun: overlapping,
    });

    const result = await service.preview(application().id);

    expect(result.experienceScore).toMatchObject({
      score: 83.33,
      status: 'PARTIAL',
      knownExperienceMonths: 30,
      summedExperienceMonths: 48,
      experienceMonthsSource: 'UNIQUE_INTERVALS',
    });
  });

  it('excludes unknown experience from the weighted score instead of treating it as zero', async () => {
    const { service } = createService({ parseRun: parseRun(null) });
    const result = await service.preview(1n);
    expect(result.experienceScore).toMatchObject({
      score: null,
      status: 'UNKNOWN',
    });
    expect(result.overallScore).toMatchObject({
      score: 100,
      status: 'PARTIAL',
      scoredWeightTotal: '0.75',
    });
  });

  it('scores education against the job minimum degree requirement', async () => {
    const { service } = createService({
      requirements: {
        ...requirements(),
        educationMinDegree: 'MASTER',
      },
      parseRun: parseRun(12, [{ degree: 'Bachelor of Science' }]),
    });
    const result = await service.preview(1n);
    expect(result.educationScore).toMatchObject({
      score: 75,
      status: 'PARTIAL',
      highestDegree: 'BACHELOR',
      requiredMinDegree: 'MASTER',
    });
    expect(result.overallScore).toMatchObject({
      score: 83.75,
      status: 'COMPLETE',
      scoredWeightTotal: '1',
    });
  });

  it('persists a succeeded match run from the exact immutable inputs', async () => {
    const {
      service,
      createPending,
      markProcessing,
      persistSucceeded,
      markFailed,
      findByIdWithResult,
    } = createService();
    await expect(service.run(application().id)).resolves.toEqual({
      id: 10n,
      status: 'SUCCEEDED',
    });
    expect(createPending).toHaveBeenCalledWith({
      applicationId: application().id,
      resumeParseRunId: 7n,
      jobVersionId: application().jobVersionId,
      pipelineVersionId: 9n,
    });
    expect(markProcessing).toHaveBeenCalledWith(10n);
    expect(persistSucceeded).toHaveBeenCalledWith(
      10n,
      application().id,
      87.5,
      expect.arrayContaining([
        expect.objectContaining({
          componentCode: 'SKILL',
          rawScore: 100,
          weight: '0.6',
          weightedScore: 60,
        }),
        expect.objectContaining({
          componentCode: 'EXPERIENCE',
          rawScore: 50,
          weight: '0.25',
          weightedScore: 12.5,
          details: expect.objectContaining({
            knownExperienceMonths: 12,
            summedExperienceMonths: 12,
            experienceMonthsSource: 'ENTRY_SUM',
          }),
        }),
        expect.objectContaining({
          componentCode: 'EDUCATION',
          rawScore: 100,
          weight: '0.15',
          weightedScore: 15,
        }),
      ]),
      [
        {
          jobVersionSkillId: 5n,
          resumeSkillId: 8n,
          status: 'MATCHED',
          similarityScore: 1,
          evidenceText: 'TypeScript',
        },
      ],
    );
    expect(markFailed).not.toHaveBeenCalled();
    expect(findByIdWithResult).toHaveBeenCalledWith(10n);
  });

  it('marks a processing run failed when persistence fails', async () => {
    const error = new Error('database write failed');
    const { service, markFailed, findByIdWithResult } = createService({
      persistError: error,
    });
    await expect(service.run(application().id)).rejects.toThrow(
      'database write failed',
    );
    expect(markFailed).toHaveBeenCalledWith(
      10n,
      'MATCHING_FAILED',
      'database write failed',
    );
    expect(findByIdWithResult).not.toHaveBeenCalled();
  });

  it('rejects missing immutable matching inputs', async () => {
    await expect(
      createService({ application: null }).service.preview(999n),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      createService({ requirements: null }).service.preview(application().id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      createService({ parseRun: null }).service.preview(application().id),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      createService({ pipeline: null }).service.preview(application().id),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
