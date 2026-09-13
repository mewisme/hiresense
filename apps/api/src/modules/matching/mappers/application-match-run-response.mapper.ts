import type {
  ApplicationMatchRunResponse,
  MatchAnalysisKind,
  MatchAnalysisWarning,
  MatchComponentExplanation,
  MatchRunStatus,
  MatchSemanticModelIdentity,
  MatchSkillSignal,
  MatchSkillStatus,
} from '@hiresense/types';
import { readResumeIntelligenceProductView } from '../../resume-parsing/utils/resume-intelligence-output.util';
import type { ApplicationMatchRunResult } from '../repositories/application-match-runs.repository';

type JsonRecord = Record<string, unknown>;

export function toApplicationMatchRunResponse(
  run: ApplicationMatchRunResult,
  options: { includeDiagnostics?: boolean } = {},
): ApplicationMatchRunResponse {
  const signalByRequirement = readSkillSignals(run);
  const explanations = run.components.map((component) => ({
    component,
    explanation: readComponentExplanation(
      component.componentCode,
      component.details,
    ),
  }));
  const warnings: MatchAnalysisWarning[] = [];
  for (const { component, explanation } of explanations) {
    if (explanation.status === 'UNKNOWN')
      warnings.push({
        code: 'COMPONENT_UNKNOWN',
        componentCode: component.componentCode,
      });
    else if (explanation.status === 'UNAVAILABLE')
      warnings.push({
        code: 'COMPONENT_UNAVAILABLE',
        componentCode: component.componentCode,
      });
  }
  return {
    id: run.publicId,
    applicationId: run.application.publicId,
    resumeParseRunId: run.resumeParseRun.publicId,
    jobVersionId: run.jobVersion.publicId,
    pipelineVersionId: run.pipelineVersion.publicId,
    status: readRunStatus(run.status),
    overallScore: run.overallScore == null ? null : Number(run.overallScore),
    startedAt: run.startedAt?.toISOString() ?? null,
    completedAt: run.completedAt?.toISOString() ?? null,
    errorCode: run.errorCode,
    errorMessage: run.errorMessage,
    createdAt: run.createdAt.toISOString(),
    pipeline: {
      id: run.pipelineVersion.publicId,
      code: run.pipelineVersion.code,
      pipelineType: run.pipelineVersion.pipelineType,
      semanticVersion: run.pipelineVersion.semanticVersion,
      codeRevision: run.pipelineVersion.codeRevision,
    },
    explainability: {
      kind: readAnalysisKind(run.pipelineVersion.code),
      scoreMeaning: 'DECISION_SUPPORT_FIT',
      semanticModel: options.includeDiagnostics ? readSemanticModel(run) : null,
      warnings,
    },
    resumeParseRun: {
      id: run.resumeParseRun.publicId,
      pipelineVersionId: run.resumeParseRun.pipelineVersion.publicId,
      status: run.resumeParseRun.status,
      detectedLanguage: run.resumeParseRun.detectedLanguage,
      startedAt: run.resumeParseRun.startedAt?.toISOString() ?? null,
      completedAt: run.resumeParseRun.completedAt?.toISOString() ?? null,
      createdAt: run.resumeParseRun.createdAt.toISOString(),
      intelligence: readResumeIntelligenceProductView(
        run.resumeParseRun.rawOutput,
      ),
    },
    components: explanations.map(({ component, explanation }) => ({
      id: component.id.toString(),
      code: component.componentCode,
      rawScore: component.rawScore == null ? null : Number(component.rawScore),
      weight: Number(component.weight),
      weightedScore:
        component.weightedScore == null
          ? null
          : Number(component.weightedScore),
      details: options.includeDiagnostics ? component.details : null,
      explanation,
    })),
    skills: run.skillResults.map((result) => ({
      id: result.id.toString(),
      status: readSkillStatus(result.status),
      signal:
        signalByRequirement.get(result.jobVersionSkillId.toString()) ??
        readFallbackSkillSignal(
          run.pipelineVersion.code,
          result.similarityScore,
        ),
      similarityScore:
        result.similarityScore == null ? null : Number(result.similarityScore),
      evidenceText: result.evidenceText,
      requirement: {
        jobVersionSkillId: result.jobVersionSkillId.toString(),
        skillId: result.jobVersionSkill.skill.publicId,
        name: result.jobVersionSkill.skill.name,
        normalizedName: result.jobVersionSkill.skill.normalizedName,
        importance: result.jobVersionSkill.importance.toString(),
        isRequired: result.jobVersionSkill.isRequired,
        weight: result.jobVersionSkill.weight.toString(),
        minExperienceMonths: result.jobVersionSkill.minExperienceMonths,
      },
      resumeSkill: result.resumeSkill
        ? {
            id: result.resumeSkill.id.toString(),
            skillId: result.resumeSkill.skill.publicId,
            name: result.resumeSkill.skill.name,
            normalizedName: result.resumeSkill.skill.normalizedName,
            confidence: result.resumeSkill.confidence?.toString() ?? null,
          }
        : null,
    })),
  };
}

function readAnalysisKind(code: string): MatchAnalysisKind {
  if (code.startsWith('matching-hybrid-')) return 'HYBRID';
  if (code.startsWith('matching-semantic-')) return 'SEMANTIC';
  if (code.startsWith('matching-baseline-')) return 'BASELINE';
  return 'OTHER';
}

function readRunStatus(value: string): MatchRunStatus {
  if (
    value === 'PENDING' ||
    value === 'PROCESSING' ||
    value === 'SUCCEEDED' ||
    value === 'FAILED'
  )
    return value;
  throw new Error(`Unsupported persisted match run status: ${value}`);
}

function readSkillStatus(value: string): MatchSkillStatus {
  if (
    value === 'MATCHED' ||
    value === 'PARTIAL' ||
    value === 'UNKNOWN' ||
    value === 'MISSING'
  )
    return value;
  throw new Error(`Unsupported persisted match skill status: ${value}`);
}

function readSkillSignals(run: ApplicationMatchRunResult) {
  const result = new Map<string, MatchSkillSignal>();
  for (const component of run.components) {
    if (component.componentCode !== 'SKILL_SEMANTIC') continue;
    const details = asRecord(component.details);
    const attribution =
      details && Array.isArray(details.attribution) ? details.attribution : [];
    for (const item of attribution) {
      const record = asRecord(item);
      if (!record || typeof record.jobVersionSkillId !== 'string') continue;
      result.set(
        record.jobVersionSkillId,
        record.signal === 'EXACT' ? 'EXACT' : 'SEMANTIC',
      );
    }
  }
  return result;
}

function readFallbackSkillSignal(
  pipelineCode: string,
  similarityScore: ApplicationMatchRunResult['skillResults'][number]['similarityScore'],
): MatchSkillSignal {
  if (pipelineCode.startsWith('matching-semantic-') && similarityScore != null)
    return 'SEMANTIC';
  return 'EXACT';
}

function readComponentExplanation(
  code: string,
  value: unknown,
): MatchComponentExplanation {
  const details = asRecord(value);
  const semantic =
    code === 'SKILL_SEMANTIC' && details
      ? {
          matchedThreshold: readNullableNumber(details.matchedThreshold),
          partialThreshold: readNullableNumber(details.partialThreshold),
          evaluatedCount: readNumber(details.evaluatedCount) ?? 0,
          matchedCount: readNumber(details.matchedCount) ?? 0,
          partialCount: readNumber(details.partialCount) ?? 0,
          unknownCount: readNumber(details.unknownCount) ?? 0,
        }
      : null;
  const experience =
    code === 'EXPERIENCE' && details
      ? {
          requiredMinMonths: readNullableNumber(details.requiredMinMonths),
          preferredMaxMonths: readNullableNumber(details.preferredMaxMonths),
          knownExperienceMonths: readNullableNumber(
            details.knownExperienceMonths,
          ),
          experienceMonthsSource: readNullableString(
            details.experienceMonthsSource,
          ),
        }
      : null;
  const education =
    code === 'EDUCATION' && details
      ? {
          requiredMinDegree: readNullableString(details.requiredMinDegree),
          highestDegree: readNullableString(details.highestDegree),
        }
      : null;
  return {
    status: details ? readNullableString(details.status) : null,
    formulaVersion: details ? readNullableString(details.formulaVersion) : null,
    configuredWeight: details
      ? readNullableNumber(details.configuredWeight)
      : null,
    effectiveWeight: details
      ? readNullableNumber(details.effectiveWeight)
      : null,
    semantic,
    experience,
    education,
  };
}

function readSemanticModel(
  run: ApplicationMatchRunResult,
): MatchSemanticModelIdentity | null {
  for (const component of run.components) {
    const details = asRecord(component.details);
    if (!details) continue;
    const sourceIdentity = asRecord(details.sourceIdentity);
    const profile =
      asRecord(sourceIdentity?.semanticProfile) ?? asRecord(details.profile);
    if (
      !profile ||
      typeof profile.provider !== 'string' ||
      typeof profile.model !== 'string' ||
      typeof profile.revision !== 'string' ||
      typeof profile.configHash !== 'string'
    )
      continue;
    const outputDimension = readNumber(profile.outputDimension);
    if (outputDimension == null) continue;
    return {
      provider: profile.provider,
      model: profile.model,
      revision: profile.revision,
      outputDimension,
      configHash: profile.configHash,
    };
  }
  return null;
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function readNullableNumber(value: unknown): number | null {
  return value == null ? null : readNumber(value);
}

function readNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}
