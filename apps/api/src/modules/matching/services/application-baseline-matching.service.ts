import { Injectable } from '@nestjs/common';
import { readResumeExperienceSummary } from '../../resume-parsing/utils/resume-intelligence-output.util';
import type {
  ApplicationMatchingInputs,
  CalculatedApplicationMatch,
} from '../types/application-matching-execution.type';
import { mapBaselineSkillResults } from '../mappers/baseline-skill-result.mapper';
import { BaselineEducationMatchingService } from './baseline-education-matching.service';
import { BaselineExperienceMatchingService } from './baseline-experience-matching.service';
import { BaselineOverallMatchingService } from './baseline-overall-matching.service';
import { BaselineSkillMatchingService } from './baseline-skill-matching.service';
import type { BaselineEducationMatchScore } from './baseline-education-matching.service';
import type { BaselineExperienceMatchScore } from './baseline-experience-matching.service';
import type { BaselineOverallMatchScore } from './baseline-overall-matching.service';
import type { BaselineSkillMatchScore } from './baseline-skill-matching.service';
import type { BaselineSkillResultProjection } from '../mappers/baseline-skill-result.mapper';

export interface ApplicationBaselineCalculation {
  applicationId: bigint;
  jobVersionId: bigint;
  resumeVersionId: bigint;
  resumeParseRunId: bigint;
  pipelineVersionId: bigint;
  pipelineCode: string;
  publicIdentity: {
    applicationId: string;
    jobVersionId: string;
    resumeVersionId: string;
    resumeParseRunId: string;
    pipelineVersionId: string;
  };
  skillScore: BaselineSkillMatchScore;
  skillResults: BaselineSkillResultProjection;
  experienceScore: BaselineExperienceMatchScore;
  educationScore: BaselineEducationMatchScore;
  overallScore: BaselineOverallMatchScore;
  persistence: CalculatedApplicationMatch;
}

@Injectable()
export class ApplicationBaselineMatchingService {
  constructor(
    private readonly baselineSkillMatchingService: BaselineSkillMatchingService,
    private readonly baselineExperienceMatchingService: BaselineExperienceMatchingService,
    private readonly baselineEducationMatchingService: BaselineEducationMatchingService,
    private readonly baselineOverallMatchingService: BaselineOverallMatchingService,
  ) {}

  calculate({
    application,
    requirements,
    parseRun,
    pipeline,
  }: ApplicationMatchingInputs): ApplicationBaselineCalculation {
    const skillScore = this.baselineSkillMatchingService.score(
      requirements.skills,
      parseRun.skills.map((skill) => ({
        resumeSkillId: skill.id,
        skillId: skill.skillId,
        evidenceText: skill.evidenceText,
      })),
    );
    const skillResults = mapBaselineSkillResults(
      requirements.skills,
      skillScore,
    );
    const experienceScore = this.baselineExperienceMatchingService.score(
      requirements.experienceMinMonths,
      requirements.experienceMaxMonths,
      parseRun.experiences,
      readResumeExperienceSummary(parseRun.rawOutput),
    );
    const educationScore = this.baselineEducationMatchingService.score(
      requirements.educationMinDegree,
      parseRun.educations,
    );
    const overallScore = this.baselineOverallMatchingService.score(
      pipeline.config,
      [
        { code: 'SKILL', score: skillScore.score, status: 'SCORED' },
        {
          code: 'EXPERIENCE',
          score: experienceScore.score,
          status: experienceScore.status,
        },
        {
          code: 'EDUCATION',
          score: educationScore.score,
          status: educationScore.status,
        },
      ],
    );

    const result = {
      applicationId: application.id,
      jobVersionId: application.jobVersionId,
      resumeVersionId: application.resumeVersionId,
      resumeParseRunId: parseRun.id,
      pipelineVersionId: pipeline.id,
      pipelineCode: pipeline.code,
      publicIdentity: {
        applicationId: application.publicId,
        jobVersionId: application.jobVersion.publicId,
        resumeVersionId: application.resumeVersion.publicId,
        resumeParseRunId: parseRun.publicId,
        pipelineVersionId: pipeline.publicId,
      },
      skillScore,
      skillResults,
      experienceScore,
      educationScore,
      overallScore,
    };
    const components = result.overallScore.components.flatMap((component) => {
      if (component.score == null || component.weightedScore == null) return [];
      const details =
        component.code === 'SKILL'
          ? {
              formulaVersion: result.skillScore.formulaVersion,
              status: component.status,
              configuredWeight: component.configuredWeight,
              matchedWeight: result.skillScore.matchedWeight,
              totalWeight: result.skillScore.totalWeight,
              required: result.skillScore.required,
              preferred: result.skillScore.preferred,
            }
          : component.code === 'EXPERIENCE'
            ? {
                formulaVersion: result.experienceScore.formulaVersion,
                status: result.experienceScore.status,
                configuredWeight: component.configuredWeight,
                requiredMinMonths: result.experienceScore.requiredMinMonths,
                preferredMaxMonths: result.experienceScore.preferredMaxMonths,
                knownExperienceMonths:
                  result.experienceScore.knownExperienceMonths,
                summedExperienceMonths:
                  result.experienceScore.summedExperienceMonths,
                experienceMonthsSource:
                  result.experienceScore.experienceMonthsSource,
                quantifiedEntryCount:
                  result.experienceScore.quantifiedEntryCount,
                unknownEntryCount: result.experienceScore.unknownEntryCount,
              }
            : component.code === 'EDUCATION'
              ? {
                  formulaVersion: result.educationScore.formulaVersion,
                  status: result.educationScore.status,
                  configuredWeight: component.configuredWeight,
                  requiredMinDegree: result.educationScore.requiredMinDegree,
                  requiredMinLevel: result.educationScore.requiredMinLevel,
                  highestDegree: result.educationScore.highestDegree,
                  highestLevel: result.educationScore.highestLevel,
                  entryCount: result.educationScore.entryCount,
                  normalizedEntryCount:
                    result.educationScore.normalizedEntryCount,
                  unknownEntryCount: result.educationScore.unknownEntryCount,
                  matchedEvidence: result.educationScore.matchedEvidence,
                }
              : {
                  status: component.status,
                  configuredWeight: component.configuredWeight,
                };
      return [
        {
          componentCode: component.code,
          rawScore: component.score,
          weight: component.effectiveWeight,
          weightedScore: component.weightedScore,
          details,
        },
      ];
    });
    return {
      ...result,
      persistence: {
        overallScore: result.overallScore.score,
        components,
        skillResults: result.skillResults.persistence,
      } satisfies CalculatedApplicationMatch,
    };
  }
}
