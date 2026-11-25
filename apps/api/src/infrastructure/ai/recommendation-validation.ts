import { createHash } from 'node:crypto';
import type {
  RecommendationCitation,
  RecommendationEvidenceUnit,
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationProfileResponse,
} from '@hiresense/types';
import { AiClientError } from './ai-client.error';

const AXES = ['DIRECT', 'TRANSFERABLE', 'UNRELATED', 'UNKNOWN'];
const REQUIREMENTS = [
  'SUPPORTED',
  'PARTIAL',
  'NOT_EVIDENCED',
  'CONTRADICTED',
  'UNKNOWN',
];
const KINDS = [
  'ROLE',
  'RESPONSIBILITY',
  'PROJECT',
  'SKILL',
  'EXPERIENCE',
  'EDUCATION',
  'CONTEXT',
];
const FIELDS = [
  'rawText',
  'title',
  'summary',
  'description',
  'responsibilities',
  'requirements',
];
type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function shape(value: unknown, keys: string[]): value is RecordValue {
  return (
    record(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function integer(value: unknown, minimum = 0): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
  );
}
function member(value: unknown, values: string[]): value is string {
  return typeof value === 'string' && values.includes(value);
}
function hash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
function invalid(evidence = false): never {
  throw new AiClientError(
    evidence
      ? 'PAIR_ASSESSMENT_INVALID_EVIDENCE'
      : 'PAIR_ASSESSMENT_INVALID_OUTPUT',
    evidence
      ? 'Recommendation assessment evidence is invalid'
      : 'Recommendation assessment response is invalid',
  );
}

/** Matches the source builder and Python: sorted object keys, compact UTF-8, ordered arrays. */
export function recommendationHash(value: unknown): string {
  const canonical = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(canonical);
    if (record(entry)) {
      return Object.fromEntries(
        Object.entries(entry)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, canonical(item)]),
      );
    }
    return entry;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)), 'utf8')
    .digest('hex');
}

/** Fresh generation is v8 only; v7 stays readable for already stored historical runs. */
const READABLE_PROMPT_VERSIONS = [
  'recommendation-pair-v7',
  'recommendation-pair-v8',
];
const REMOTE_PROVIDERS = ['openai-compatible', 'anthropic'];

export function isRecommendationLlmProfile(
  value: unknown,
): value is RecommendationLlmProfile {
  if (
    !shape(value, [
      'provider',
      'model',
      'revision',
      'device',
      'dtype',
      'configHash',
      'promptVersion',
      'schemaVersion',
      'maxContextLength',
      'maxNewTokens',
      'temperature',
    ])
  )
    return false;
  const identity =
    text(value.provider) &&
    text(value.model) &&
    typeof value.device === 'string' &&
    typeof value.dtype === 'string' &&
    typeof value.revision === 'string'
      ? REMOTE_PROVIDERS.includes(value.provider)
        ? // A remote deployment has no immutable snapshot: a configured revision
          // or deployment fingerprint is the strongest identity available.
          text(value.revision) &&
          value.device === 'remote' &&
          value.dtype === 'api'
        : /^[a-f0-9]{40,64}$/.test(value.revision) &&
          /^(?:cpu|cuda(?::\d+)?|mps|xpu(?::\d+)?)$/.test(value.device) &&
          member(value.dtype, ['float32', 'float16', 'bfloat16'])
      : false;
  return (
    identity &&
    hash(value.configHash) &&
    member(value.promptVersion, READABLE_PROMPT_VERSIONS) &&
    value.schemaVersion === '1' &&
    value.temperature === 0 &&
    integer(value.maxContextLength, 1) &&
    integer(value.maxNewTokens, 1) &&
    value.maxNewTokens < value.maxContextLength
  );
}

export function validateRecommendationProfile(
  value: unknown,
): RecommendationProfileResponse {
  if (
    !shape(value, ['state', 'configuredFingerprint', 'profile']) ||
    !member(value.state, [
      'DISABLED',
      'UNINITIALIZED',
      'LOADING',
      'READY',
      'FAILED',
    ]) ||
    !hash(value.configuredFingerprint) ||
    (value.state === 'READY'
      ? !isRecommendationLlmProfile(value.profile)
      : value.profile !== null)
  ) {
    throw new AiClientError(
      'AI_INVALID_RESPONSE',
      'AI service returned an invalid recommendation profile response',
    );
  }
  return value as unknown as RecommendationProfileResponse;
}

export function validateRecommendationRequest(
  input: RecommendationPairAssessmentRequest,
): void {
  if (
    !shape(input, [
      'version',
      'resumeParseRunId',
      'jobVersionId',
      'inputHash',
      'resumeEvidence',
      'jobEvidence',
      'requirements',
      'sourceCoverage',
    ]) ||
    input.version !== '1' ||
    !text(input.resumeParseRunId) ||
    !text(input.jobVersionId) ||
    !hash(input.inputHash) ||
    !shape(input.sourceCoverage, [
      'totalResumeUnits',
      'totalJobUnits',
      'totalRequirements',
    ])
  )
    invalid(true);
  const validUnits = (
    units: unknown,
    resume: boolean,
    max: number,
  ): units is RecommendationEvidenceUnit[] => {
    if (!Array.isArray(units) || units.length === 0 || units.length > max)
      return false;
    const ids = new Set<string>();
    return units.every((unit: unknown) => {
      if (
        !shape(unit, ['id', 'kind', 'sourceField', 'text']) ||
        !text(unit.id) ||
        unit.id.length > 160 ||
        ids.has(unit.id) ||
        !member(unit.kind, KINDS) ||
        !member(unit.sourceField, FIELDS) ||
        (resume
          ? unit.sourceField !== 'rawText'
          : unit.sourceField === 'rawText') ||
        !text(unit.text) ||
        Array.from(unit.text).length > 800
      )
        return false;
      ids.add(unit.id);
      return true;
    });
  };
  if (
    !validUnits(input.resumeEvidence, true, 64) ||
    !validUnits(input.jobEvidence, false, 32) ||
    !Array.isArray(input.requirements) ||
    input.requirements.length > 8
  )
    invalid(true);
  const jobs = new Map(input.jobEvidence.map((unit) => [unit.id, unit]));
  const requirementIds = new Set<string>();
  for (const unit of input.requirements) {
    if (
      !shape(unit, ['id', 'kind', 'text', 'priority', 'jobUnitId']) ||
      !text(unit.id) ||
      unit.id.length > 160 ||
      requirementIds.has(unit.id) ||
      !member(unit.kind, ['SKILL', 'EXPERIENCE', 'EDUCATION', 'OTHER']) ||
      !text(unit.text) ||
      Array.from(unit.text).length > 800 ||
      !member(unit.priority, ['REQUIRED', 'PREFERRED', 'UNSPECIFIED']) ||
      !text(unit.jobUnitId) ||
      !jobs.get(unit.jobUnitId)?.text.includes(unit.text)
    )
      invalid(true);
    requirementIds.add(unit.id);
  }
  const coverage = input.sourceCoverage;
  if (
    !integer(coverage.totalResumeUnits, input.resumeEvidence.length) ||
    !integer(coverage.totalJobUnits, input.jobEvidence.length) ||
    !integer(coverage.totalRequirements, input.requirements.length)
  )
    invalid(true);
  const { inputHash, ...body } = input;
  if (recommendationHash(body) !== inputHash) invalid(true);
}

function selectedIds(
  value: unknown,
  units: Array<{ id: string }>,
): value is string[] {
  if (
    !Array.isArray(value) ||
    !value.every(text) ||
    new Set(value).size !== value.length
  )
    return false;
  const selected = new Set(value);
  // Selection may remove units, but must never reorder or introduce source units.
  return (
    units
      .filter((unit) => selected.has(unit.id))
      .map((unit) => unit.id)
      .every((id, index) => id === value[index]) &&
    value.every((id) => units.some((unit) => unit.id === id))
  );
}

export function validateRecommendationAssessment(
  value: unknown,
  input: RecommendationPairAssessmentRequest,
): RecommendationPairAssessmentResponse {
  if (
    !shape(value, [
      'version',
      'resumeParseRunId',
      'jobVersionId',
      'inputHash',
      'profile',
      'role',
      'responsibilities',
      'domain',
      'requirements',
      'context',
      'warnings',
    ]) ||
    value.version !== '1' ||
    value.resumeParseRunId !== input.resumeParseRunId ||
    value.jobVersionId !== input.jobVersionId ||
    value.inputHash !== input.inputHash ||
    !isRecommendationLlmProfile(value.profile) ||
    !Array.isArray(value.warnings) ||
    !value.warnings.every((warning) => typeof warning === 'string')
  )
    invalid();
  const context = value.context;
  if (
    !shape(context, [
      'omittedResumeUnits',
      'omittedJobUnits',
      'omittedRequirements',
      'selectedResumeUnitIds',
      'selectedJobUnitIds',
      'selectedRequirementIds',
    ]) ||
    !selectedIds(context.selectedResumeUnitIds, input.resumeEvidence) ||
    !selectedIds(context.selectedJobUnitIds, input.jobEvidence) ||
    !selectedIds(context.selectedRequirementIds, input.requirements) ||
    !integer(context.omittedResumeUnits) ||
    !integer(context.omittedJobUnits) ||
    !integer(context.omittedRequirements) ||
    context.omittedResumeUnits !==
      input.sourceCoverage.totalResumeUnits -
        context.selectedResumeUnitIds.length ||
    context.omittedJobUnits !==
      input.sourceCoverage.totalJobUnits - context.selectedJobUnitIds.length ||
    context.omittedRequirements !==
      input.sourceCoverage.totalRequirements -
        context.selectedRequirementIds.length
  )
    invalid(true);
  const selectedResume = context.selectedResumeUnitIds;
  const selectedJob = context.selectedJobUnitIds;
  const selectedRequirements = context.selectedRequirementIds;
  const resume = new Map(
    input.resumeEvidence
      .filter((unit) => selectedResume.includes(unit.id))
      .map((unit) => [unit.id, unit]),
  );
  const job = new Map(
    input.jobEvidence
      .filter((unit) => selectedJob.includes(unit.id))
      .map((unit) => [unit.id, unit]),
  );
  for (const side of [resume, job]) {
    const units = [...side.values()];
    if (
      !units.some((unit) => ['ROLE', 'CONTEXT'].includes(unit.kind)) ||
      !units.some((unit) => ['RESPONSIBILITY', 'CONTEXT'].includes(unit.kind))
    )
      invalid(true);
  }
  const citations = (items: unknown): items is RecommendationCitation[] => {
    if (!Array.isArray(items) || items.length > 4) return false;
    return items.every((citation: unknown) => {
      if (
        !shape(citation, ['source', 'unitId', 'quote']) ||
        !member(citation.source, ['RESUME', 'JOB']) ||
        !text(citation.unitId) ||
        !text(citation.quote) ||
        Array.from(citation.quote).length > 240
      )
        return false;
      const unit = (citation.source === 'RESUME' ? resume : job).get(
        citation.unitId,
      );
      return !!unit && unit.text.includes(citation.quote);
    });
  };
  const twoSided = (
    items: RecommendationCitation[],
    backingId?: string,
  ): boolean =>
    items.some((citation) => citation.source === 'RESUME') &&
    items.some(
      (citation) =>
        citation.source === 'JOB' &&
        (!backingId || citation.unitId === backingId),
    );
  for (const axis of [value.role, value.responsibilities, value.domain]) {
    if (!shape(axis, ['status', 'citations']) || !member(axis.status, AXES))
      invalid();
    if (
      !citations(axis.citations) ||
      (axis.status !== 'UNKNOWN' && !twoSided(axis.citations))
    )
      invalid(true);
  }
  if (
    !Array.isArray(value.requirements) ||
    value.requirements.length !== selectedRequirements.length
  )
    invalid();
  const seen = new Set<string>();
  for (const judgment of value.requirements as unknown[]) {
    if (
      !shape(judgment, ['requirementId', 'status', 'citations']) ||
      !text(judgment.requirementId) ||
      !selectedRequirements.includes(judgment.requirementId) ||
      seen.has(judgment.requirementId) ||
      !member(judgment.status, REQUIREMENTS)
    )
      invalid();
    seen.add(judgment.requirementId);
    const requirement = input.requirements.find(
      (unit) => unit.id === judgment.requirementId,
    );
    if (
      !requirement ||
      !job.has(requirement.jobUnitId) ||
      !citations(judgment.citations) ||
      (['SUPPORTED', 'PARTIAL', 'CONTRADICTED'].includes(judgment.status) &&
        !twoSided(judgment.citations, requirement.jobUnitId))
    )
      invalid(true);
  }
  return value as unknown as RecommendationPairAssessmentResponse;
}
