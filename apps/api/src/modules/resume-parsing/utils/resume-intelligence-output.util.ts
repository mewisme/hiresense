import type {
  AiEvidenceSpan,
  ResumeIntelligenceEducation,
  ResumeIntelligenceExperience,
  ResumeIntelligenceProductView,
  ResumeIntelligenceSection,
  ResumeExperienceSummary,
} from '@hiresense/types';

export function readResumeExperienceSummary(
  rawOutput: unknown,
): ResumeExperienceSummary | null {
  if (!isRecord(rawOutput) || !isRecord(rawOutput.intelligence)) return null;
  const value = rawOutput.intelligence;
  if (value.version !== '2' || !isRecord(value.experienceSummary)) return null;
  const summedMonths = readNonNegativeInteger(
    value.experienceSummary.summedMonths,
  );
  const uniqueMonths = readNonNegativeInteger(
    value.experienceSummary.uniqueMonths,
  );
  if (
    summedMonths === null ||
    uniqueMonths === null ||
    uniqueMonths > summedMonths
  )
    return null;
  return { summedMonths, uniqueMonths };
}

export function readResumeIntelligenceProductView(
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
  const experienceSummary = readResumeExperienceSummary(rawOutput);
  if (!experienceSummary) return null;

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
    experienceSummary,
    warnings: Array.isArray(value.warnings)
      ? value.warnings.filter(
          (warning): warning is string => typeof warning === 'string',
        )
      : [],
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
