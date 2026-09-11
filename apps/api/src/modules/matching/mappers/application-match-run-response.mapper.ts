import type {
  AiEvidenceSpan,
  ResumeIntelligenceEducation,
  ResumeIntelligenceExperience,
  ResumeIntelligenceProductView,
  ResumeIntelligenceSection,
} from '@hiresense/types';
import type { ApplicationMatchRunResult } from '../repositories/application-match-runs.repository';

export function toApplicationMatchRunResponse(run: ApplicationMatchRunResult) {
  return {
    id: run.id,
    applicationId: run.applicationId,
    resumeParseRunId: run.resumeParseRunId,
    jobVersionId: run.jobVersionId,
    pipelineVersionId: run.pipelineVersionId,
    status: run.status,
    overallScore: run.overallScore ? Number(run.overallScore) : null,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    errorCode: run.errorCode,
    errorMessage: run.errorMessage,
    createdAt: run.createdAt,
    pipeline: {
      id: run.pipelineVersion.id,
      code: run.pipelineVersion.code,
      pipelineType: run.pipelineVersion.pipelineType,
      semanticVersion: run.pipelineVersion.semanticVersion,
      codeRevision: run.pipelineVersion.codeRevision,
    },
    resumeParseRun: {
      id: run.resumeParseRun.id,
      pipelineVersionId: run.resumeParseRun.pipelineVersionId,
      status: run.resumeParseRun.status,
      detectedLanguage: run.resumeParseRun.detectedLanguage,
      startedAt: run.resumeParseRun.startedAt,
      completedAt: run.resumeParseRun.completedAt,
      createdAt: run.resumeParseRun.createdAt,
      intelligence: readResumeIntelligence(run.resumeParseRun.rawOutput),
    },
    components: run.components.map((component) => ({
      id: component.id,
      code: component.componentCode,
      rawScore: Number(component.rawScore),
      weight: Number(component.weight),
      weightedScore: Number(component.weightedScore),
      details: component.details,
    })),
    skills: run.skillResults.map((result) => ({
      id: result.id,
      status: result.status,
      similarityScore: result.similarityScore
        ? Number(result.similarityScore)
        : null,
      evidenceText: result.evidenceText,
      requirement: {
        jobVersionSkillId: result.jobVersionSkillId,
        skillId: result.jobVersionSkill.skillId,
        name: result.jobVersionSkill.skill.name,
        normalizedName: result.jobVersionSkill.skill.normalizedName,
        importance: result.jobVersionSkill.importance,
        isRequired: result.jobVersionSkill.isRequired,
        weight: result.jobVersionSkill.weight.toString(),
        minExperienceMonths: result.jobVersionSkill.minExperienceMonths,
      },
      resumeSkill: result.resumeSkill
        ? {
            id: result.resumeSkill.id,
            skillId: result.resumeSkill.skillId,
            name: result.resumeSkill.skill.name,
            normalizedName: result.resumeSkill.skill.normalizedName,
            confidence: result.resumeSkill.confidence?.toString() ?? null,
          }
        : null,
    })),
  };
}

function readResumeIntelligence(
  rawOutput: unknown,
): ResumeIntelligenceProductView | null {
  if (!isRecord(rawOutput) || !isRecord(rawOutput.intelligence)) return null;
  const value = rawOutput.intelligence;
  if (
    value.version !== '2' ||
    !Array.isArray(value.sections) ||
    !Array.isArray(value.experiences) ||
    !Array.isArray(value.educations)
  )
    return null;
  if (!isRecord(value.experienceSummary)) return null;
  const summedMonths = readNonNegativeInteger(
    value.experienceSummary.summedMonths,
  );
  const uniqueMonths = readNonNegativeInteger(
    value.experienceSummary.uniqueMonths,
  );
  if (summedMonths === null || uniqueMonths === null) return null;

  const sections = value.sections.map(readSection);
  const experiences = value.experiences.map(readExperience);
  const educations = value.educations.map(readEducation);
  if (
    sections.some((item) => item === null) ||
    experiences.some((item) => item === null) ||
    educations.some((item) => item === null)
  )
    return null;

  return {
    sections: sections as ResumeIntelligenceSection[],
    experiences: experiences as ResumeIntelligenceExperience[],
    educations: educations as ResumeIntelligenceEducation[],
    experienceSummary: { summedMonths, uniqueMonths },
  };
}

function readSection(value: unknown): ResumeIntelligenceSection | null {
  if (
    !isRecord(value) ||
    typeof value.code !== 'string' ||
    typeof value.text !== 'string'
  )
    return null;
  if (typeof value.title !== 'string' && value.title !== null) return null;
  if (!Array.isArray(value.evidence)) return null;
  const evidence = value.evidence.map(readEvidence);
  if (evidence.some((item) => item === null)) return null;
  return {
    code: value.code,
    title: value.title,
    text: value.text,
    evidence: evidence as AiEvidenceSpan[],
  };
}

function readEvidence(value: unknown): AiEvidenceSpan | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null;
  const start = readNullableNonNegativeInteger(value.start);
  const end = readNullableNonNegativeInteger(value.end);
  const page = readNullableNonNegativeInteger(value.page);
  if (start === undefined || end === undefined || page === undefined)
    return null;
  return { text: value.text, start, end, page };
}

function readExperience(value: unknown): ResumeIntelligenceExperience | null {
  if (!isRecord(value)) return null;
  if (
    !isNullableString(value.companyName) ||
    !isNullableString(value.jobTitle) ||
    typeof value.startDate !== 'string'
  )
    return null;
  if (
    !isNullableString(value.endDate) ||
    typeof value.isCurrent !== 'boolean' ||
    !isNullableString(value.description)
  )
    return null;
  if (
    !Array.isArray(value.responsibilities) ||
    !value.responsibilities.every((item) => typeof item === 'string') ||
    typeof value.rawDateRange !== 'string'
  )
    return null;
  const experienceMonths = readNonNegativeInteger(value.experienceMonths);
  const ordinal = readNonNegativeInteger(value.ordinal);
  if (
    experienceMonths === null ||
    ordinal === null ||
    !isConfidence(value.confidence)
  )
    return null;
  return {
    companyName: value.companyName,
    jobTitle: value.jobTitle,
    startDate: value.startDate,
    endDate: value.endDate,
    isCurrent: value.isCurrent,
    description: value.description,
    responsibilities: value.responsibilities,
    rawDateRange: value.rawDateRange,
    experienceMonths,
    ordinal,
    confidence: value.confidence,
  };
}

function readEducation(value: unknown): ResumeIntelligenceEducation | null {
  if (!isRecord(value)) return null;
  if (
    !isNullableString(value.institutionName) ||
    !isNullableString(value.degree) ||
    !isNullableString(value.fieldOfStudy)
  )
    return null;
  if (
    !isNullableString(value.startDate) ||
    !isNullableString(value.endDate) ||
    !isNullableString(value.description)
  )
    return null;
  const ordinal = readNonNegativeInteger(value.ordinal);
  if (ordinal === null || !isConfidence(value.confidence)) return null;
  return {
    institutionName: value.institutionName,
    degree: value.degree,
    fieldOfStudy: value.fieldOfStudy,
    startDate: value.startDate,
    endDate: value.endDate,
    description: value.description,
    ordinal,
    confidence: value.confidence,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null;
}

function isConfidence(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

function readNonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function readNullableNonNegativeInteger(
  value: unknown,
): number | null | undefined {
  return value === null ? null : (readNonNegativeInteger(value) ?? undefined);
}
