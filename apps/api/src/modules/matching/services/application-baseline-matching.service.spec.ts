import { describe, expect, it } from '@jest/globals';
import type { ApplicationMatchingInputs } from '../types/application-matching-execution.type';
import { ApplicationBaselineMatchingService } from './application-baseline-matching.service';
import { BaselineEducationMatchingService } from './baseline-education-matching.service';
import { BaselineExperienceMatchingService } from './baseline-experience-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';
import { BaselineSkillMatchingService } from './baseline-skill-matching.service';
import type { JobSkillRequirementSnapshot } from './job-skill-requirements.service';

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
    requirements?: JobSkillRequirementSnapshot;
    parseRun?: MockParseRun;
    pipeline?: MockPipeline;
  } = {},
) {
  const service = new ApplicationBaselineMatchingService(
    new BaselineSkillMatchingService(),
    new BaselineExperienceMatchingService(),
    new BaselineEducationMatchingService(),
    new BaselineOverallMatchingService(),
  );
  const inputs = {
    application: application(),
    requirements: options.requirements ?? requirements(),
    parseRun: options.parseRun ?? parseRun(),
    pipeline: options.pipeline ?? pipeline(),
  } as unknown as ApplicationMatchingInputs;
  return { service, inputs };
}

describe('ApplicationBaselineMatchingService', () => {
  it('calculates skill, experience, education and overall score from the exact application snapshot', async () => {
    const { service, inputs } = createService();
    await expect(service.calculate(inputs)).toMatchObject({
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
    const { service, inputs } = createService({
      requirements: { ...requirements(), experienceMinMonths: 36 },
      parseRun: overlapping,
    });

    const result = await service.calculate(inputs);

    expect(result.experienceScore).toMatchObject({
      score: 83.33,
      status: 'PARTIAL',
      knownExperienceMonths: 30,
      summedExperienceMonths: 48,
      experienceMonthsSource: 'UNIQUE_INTERVALS',
    });
  });

  it('excludes unknown experience from the weighted score instead of treating it as zero', async () => {
    const { service, inputs } = createService({ parseRun: parseRun(null) });
    const result = await service.calculate(inputs);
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
    const { service, inputs } = createService({
      requirements: {
        ...requirements(),
        educationMinDegree: 'MASTER',
      },
      parseRun: parseRun(12, [{ degree: 'Bachelor of Science' }]),
    });
    const result = await service.calculate(inputs);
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
  it('returns complete persistence payload without owning lifecycle', () => {
    const { service, inputs } = createService();
    const result = service.calculate(inputs);
    expect(result.persistence).toMatchObject({
      overallScore: 87.5,
      components: expect.arrayContaining([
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
      skillResults: [
        {
          jobVersionSkillId: 5n,
          resumeSkillId: 8n,
          status: 'MATCHED',
          similarityScore: 1,
          evidenceText: 'TypeScript',
        },
      ],
    });
  });
});
