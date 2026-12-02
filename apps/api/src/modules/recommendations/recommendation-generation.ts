import type {
  InferenceMessage,
  RecommendationAxisJudgment,
  RecommendationCitation,
  RecommendationEvidenceUnit,
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationRequirementUnit,
} from '@hiresense/types';
import { z } from 'zod';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import {
  InferenceJsonError,
  parseStrictJsonObject,
} from '../../infrastructure/ai/inference-json.util';
import { REMOTE_BYTES_PER_TOKEN } from '../../infrastructure/ai/inference-profile.util';
import type {
  InferenceAttemptRequest,
  InferenceGenerationPlan,
  InferenceGenerationResult,
  InferenceModelIdentity,
  InferenceTarget,
  TokenCountInput,
} from '../../infrastructure/ai/inference.types';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import { buildRecommendationMessages } from './recommendation-prompt';
import {
  RECOMMENDATION_PROMPT_VERSION,
  RECOMMENDATION_SCHEMA_VERSION,
} from './recommendation-ranking';

/** Decoder-visible contract of the fixed requirement-map schema (identity input). */
export const RECOMMENDATION_GENERATION_CONTRACT =
  'fixed-requirement-map-source-quotes-v1';
const MAX_QUOTE_UTF16_LENGTH = 80;
const MAX_QUOTE_WORDS = 8;
/** Source citations are capped for every provider, not only the local decoder. */
const MAX_CITATION_UTF16_LENGTH = 240;

type Json = Record<string, unknown>;
type AxisName = 'role' | 'responsibilities' | 'domain';
const AXES: AxisName[] = ['role', 'responsibilities', 'domain'];
const GROUNDED_AXIS_STATUSES = ['DIRECT', 'TRANSFERABLE', 'UNRELATED'];
const GROUNDED_REQUIREMENT_STATUSES = ['SUPPORTED', 'PARTIAL', 'CONTRADICTED'];

export interface PairContextUnits {
  resumeUnits: RecommendationEvidenceUnit[];
  jobUnits: RecommendationEvidenceUnit[];
  requirements: RecommendationRequirementUnit[];
}

export interface SelectedPairContext extends PairContextUnits {
  manifest: RecommendationPairAssessmentResponse['context'];
  messages: InferenceMessage[];
}

interface GeneratedAssessment {
  role: RecommendationAxisJudgment;
  responsibilities: RecommendationAxisJudgment;
  domain: RecommendationAxisJudgment;
  requirements: Array<{
    requirementId: string;
    status: RecommendationPairAssessmentResponse['requirements'][number]['status'];
    citations: RecommendationCitation[];
  }>;
}

function invalidEvidence(): AiClientError {
  return new AiClientError(
    'PAIR_ASSESSMENT_INVALID_EVIDENCE',
    'Recommendation evidence is invalid',
  );
}
function invalidOutput(message: string): AiClientError {
  return new AiClientError('PAIR_ASSESSMENT_INVALID_OUTPUT', message);
}

/**
 * Runtime identity + recommendation generation policy. The runtime identity
 * contributes the actual loaded revision/device/dtype and decoder; recruitment
 * prompt/schema/budget never reach the generic inference service.
 */
export function composeRecommendationProfile(
  identity: InferenceModelIdentity,
  maxNewTokens: number,
  /** Post-generation verification identity; absent keeps the unverified identity byte for byte. */
  verification: string | null = null,
): RecommendationLlmProfile {
  return {
    provider: identity.provider,
    model: identity.model,
    revision: identity.revision,
    device: identity.device,
    dtype: identity.dtype,
    configHash: recommendationHash({
      configured: identity.configHash,
      decoder: identity.decoder,
      generation: {
        contract: RECOMMENDATION_GENERATION_CONTRACT,
        maxQuoteUtf16Length: MAX_QUOTE_UTF16_LENGTH,
        ...(verification ? { verification } : {}),
        // Remote providers get free-text quotes (see buildGeneratedSchema), a different decoder contract.
        ...(identity.device === 'remote'
          ? { quoteSchema: 'free-text-v1' }
          : {}),
      },
    }),
    promptVersion: RECOMMENDATION_PROMPT_VERSION,
    schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
    maxContextLength: identity.maxContextLength,
    maxNewTokens,
    temperature: 0,
  };
}

// Python `\s` (str patterns) differs from JS `\s` at U+001C-U+001F/U+0085/U+FEFF.
const WS =
  '\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const QUOTE_SEPARATOR = new RegExp(`[${WS}]{2,}|["\\\\\\x00-\\x1f]`, 'u');
const WORD = new RegExp(`[^${WS}]+`, 'gu');
const REPEATED_SPACE = new RegExp(`[${WS}]{2,}`, 'u');

/**
 * Finite literal phrases, never normalized or spanning masked whitespace.
 * The pinned local token enforcer cannot represent escaped quote/backslash
 * characters in string enums; split there rather than claim they are supported.
 */
export function sourceQuoteFragments(text: string): string[] {
  const fragments = new Set<string>();
  for (const segment of text.split(QUOTE_SEPARATOR)) {
    const words = [...segment.matchAll(WORD)];
    for (let start = 0; start < words.length; start += 1) {
      for (let count = 1; count <= MAX_QUOTE_WORDS; count += 1) {
        if (start + count > words.length) break;
        const first = words[start]!;
        const last = words[start + count - 1]!;
        const phrase = segment.slice(first.index, last.index + last[0].length);
        if (phrase.length <= MAX_QUOTE_UTF16_LENGTH) fragments.add(phrase);
      }
    }
  }
  return [...fragments];
}

/**
 * Only fixed objects, enums and object unions are used: tuple/prefixItems and
 * uniqueItems are not implemented by the local parser. Required unique object
 * keys enforce requirement identity/count instead.
 */
export function buildGeneratedSchema(
  context: PairContextUnits,
  quotes: Map<string, string[]> = new Map(),
  /**
   * Remote providers cannot take the enumerated phrase list (megabytes, far
   * over provider schema limits); quotes stay a bounded string there and are
   * still validated against the source text after generation.
   */
  compactQuotes = false,
): Json {
  const objectSchema = (properties: Record<string, Json>): Json => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  });
  const enumOf = (values: string[]): Json => ({ type: 'string', enum: values });
  const fragments = (text: string) => {
    let found = quotes.get(text);
    if (!found) {
      found = sourceQuoteFragments(text);
      quotes.set(text, found);
    }
    return found;
  };
  const citationChoices = (
    source: string,
    units: RecommendationEvidenceUnit[],
  ): Json => {
    const choices: Json[] = [];
    for (const unit of units) {
      if (compactQuotes) {
        if (unit.text.trim().length > 0)
          choices.push(
            objectSchema({
              source: enumOf([source]),
              unitId: enumOf([unit.id]),
              quote: {
                type: 'string',
                minLength: 1,
                maxLength: MAX_QUOTE_UTF16_LENGTH,
              },
            }),
          );
        continue;
      }
      const phrases = fragments(unit.text);
      if (phrases.length > 0)
        choices.push(
          objectSchema({
            source: enumOf([source]),
            unitId: enumOf([unit.id]),
            quote: enumOf(phrases),
          }),
        );
    }
    if (choices.length === 0) throw invalidEvidence();
    return { anyOf: choices };
  };
  const resume = citationChoices('RESUME', context.resumeUnits);
  const job = citationChoices('JOB', context.jobUnits);
  const judgment = (
    grounded: string[],
    empty: string[],
    jobCitation: Json,
  ): Json => ({
    anyOf: [
      objectSchema({
        status: enumOf(grounded),
        citations: objectSchema({ RESUME: resume, JOB: jobCitation }),
      }),
      objectSchema({ status: enumOf(empty), citations: objectSchema({}) }),
    ],
  });
  const axes = Object.fromEntries(
    AXES.map((name) => [
      name,
      judgment(GROUNDED_AXIS_STATUSES, ['UNKNOWN'], job),
    ]),
  );
  const jobs = new Map(context.jobUnits.map((unit) => [unit.id, unit]));
  const requirements = Object.fromEntries(
    context.requirements.map((requirement) => {
      const backing = jobs.get(requirement.jobUnitId);
      if (!backing) throw invalidEvidence();
      return [
        requirement.id,
        judgment(
          GROUNDED_REQUIREMENT_STATUSES,
          ['NOT_EVIDENCED', 'UNKNOWN'],
          citationChoices('JOB', [backing]),
        ),
      ];
    }),
  );
  return objectSchema({ ...axes, requirements: objectSchema(requirements) });
}

const citationSchema = z.strictObject({
  source: z.enum(['RESUME', 'JOB']),
  unitId: z.string(),
  quote: z.string().min(1),
});
const citationsSchema = z.strictObject({
  RESUME: citationSchema.nullable().optional(),
  JOB: citationSchema.nullable().optional(),
});
const axisSchema = z.strictObject({
  status: z.enum(['DIRECT', 'TRANSFERABLE', 'UNRELATED', 'UNKNOWN']),
  citations: citationsSchema,
});
const requirementSchema = z.strictObject({
  status: z.enum([
    'SUPPORTED',
    'PARTIAL',
    'NOT_EVIDENCED',
    'CONTRADICTED',
    'UNKNOWN',
  ]),
  citations: citationsSchema,
});
/** Internal decoder map; never exposed as a replacement wire contract. */
const constrainedSchema = z.strictObject({
  role: axisSchema,
  responsibilities: axisSchema,
  domain: axisSchema,
  requirements: z.record(z.string(), requirementSchema),
});

/** Strict RFC 8259 object: no comments, trailing commas, duplicate keys or repair. */
export function parseGeneratedJson(text: string): Json {
  try {
    return parseStrictJsonObject(text);
  } catch (error) {
    if (error instanceof InferenceJsonError)
      throw invalidOutput('Assessment output is not a valid JSON object');
    throw error;
  }
}

type GeneratedCitations = z.infer<typeof citationsSchema>;

function convertJudgment(
  status: string,
  citations: GeneratedCitations,
  grounded: boolean,
): { status: string; citations: RecommendationCitation[] } {
  const present = Object.keys(citations).sort();
  if (grounded ? present.join() !== 'JOB,RESUME' : present.length > 0)
    throw invalidEvidence();
  const result: RecommendationCitation[] = [];
  for (const source of ['RESUME', 'JOB'] as const) {
    const citation = citations[source];
    if (!grounded) continue;
    if (!citation || citation.source !== source) throw invalidEvidence();
    result.push(citation);
  }
  return { status, citations: result };
}

export function parseGeneratedAssessment(
  generated: Json,
  context: PairContextUnits,
): GeneratedAssessment {
  const parsed = constrainedSchema.safeParse(generated);
  if (!parsed.success)
    throw invalidOutput('Assessment output does not match the schema');
  const constrained = parsed.data;
  const expected = context.requirements.map((unit) => unit.id);
  const keys = Object.keys(constrained.requirements);
  if (
    keys.length !== expected.length ||
    !expected.every((id) => Object.hasOwn(constrained.requirements, id)) ||
    expected.length > 8
  )
    throw invalidOutput('Requirement assessments are incomplete or unexpected');
  const axis = (name: AxisName) => {
    const value = constrained[name];
    return convertJudgment(
      value.status,
      value.citations,
      value.status !== 'UNKNOWN',
    ) as RecommendationAxisJudgment;
  };
  return {
    role: axis('role'),
    responsibilities: axis('responsibilities'),
    domain: axis('domain'),
    requirements: expected.map((requirementId) => {
      const value = constrained.requirements[requirementId]!;
      return {
        requirementId,
        ...convertJudgment(
          value.status,
          value.citations,
          GROUNDED_REQUIREMENT_STATUSES.includes(value.status),
        ),
      } as GeneratedAssessment['requirements'][number];
    }),
  };
}

export function validateGeneratedAssessment(
  assessment: GeneratedAssessment,
  context: PairContextUnits,
): void {
  const resume = new Map(context.resumeUnits.map((unit) => [unit.id, unit]));
  const jobs = new Map(context.jobUnits.map((unit) => [unit.id, unit]));
  const sidesOf = (citations: RecommendationCitation[]): Set<string> => {
    const seen = new Set<string>();
    for (const citation of citations) {
      const unit = (citation.source === 'RESUME' ? resume : jobs).get(
        citation.unitId,
      );
      const key = JSON.stringify([
        citation.source,
        citation.unitId,
        citation.quote,
      ]);
      if (
        !unit ||
        citation.quote.trim().length === 0 ||
        !unit.text.includes(citation.quote) ||
        citation.quote.length > MAX_CITATION_UTF16_LENGTH ||
        seen.has(key) ||
        REPEATED_SPACE.test(citation.quote)
      )
        throw invalidEvidence();
      seen.add(key);
    }
    return new Set(citations.map((citation) => citation.source));
  };
  const both = (sides: Set<string>) =>
    sides.size === 2 && sides.has('RESUME') && sides.has('JOB');
  for (const axis of [
    assessment.role,
    assessment.responsibilities,
    assessment.domain,
  ]) {
    if (axis.status !== 'UNKNOWN' && !both(sidesOf(axis.citations)))
      throw invalidEvidence();
    if (axis.status === 'UNKNOWN') sidesOf(axis.citations);
  }
  const required = new Map(context.requirements.map((unit) => [unit.id, unit]));
  const ids = assessment.requirements.map((item) => item.requirementId);
  if (
    ids.length !== required.size ||
    ids.some((id, index) => id !== context.requirements[index]!.id)
  )
    throw invalidOutput('Requirement assessments are incomplete or duplicated');
  for (const judgment of assessment.requirements) {
    const sides = sidesOf(judgment.citations);
    const backingId = required.get(judgment.requirementId)!.jobUnitId;
    if (
      judgment.citations.some(
        (citation) =>
          citation.source === 'JOB' && citation.unitId !== backingId,
      )
    )
      throw invalidEvidence();
    if (
      GROUNDED_REQUIREMENT_STATUSES.includes(judgment.status) &&
      (!both(sides) ||
        !judgment.citations.some(
          (citation) =>
            citation.source === 'JOB' && citation.unitId === backingId,
        ))
    )
      throw invalidEvidence();
  }
}

function hasMinimumContext(units: RecommendationEvidenceUnit[]): boolean {
  return (
    units.some((unit) => unit.kind === 'ROLE' || unit.kind === 'CONTEXT') &&
    units.some(
      (unit) => unit.kind === 'RESPONSIBILITY' || unit.kind === 'CONTEXT',
    )
  );
}

const UNIT_PRIORITY: Record<RecommendationEvidenceUnit['kind'], number> = {
  ROLE: 0,
  RESPONSIBILITY: 1,
  PROJECT: 1,
  SKILL: 2,
  EXPERIENCE: 2,
  EDUCATION: 3,
  CONTEXT: 4,
};
const REQUIREMENT_PRIORITY: Record<
  RecommendationRequirementUnit['priority'],
  number
> = { REQUIRED: 0, PREFERRED: 1, UNSPECIFIED: 2 };

/**
 * Drops the least important evidence until the prompt and output budget fit.
 * Highest numeric priority is least important; later units go first within a
 * priority and selected lists keep source order. `fits` owns token counting.
 */
export async function selectPairContext(
  request: RecommendationPairAssessmentRequest,
  fits: (candidate: SelectedPairContext) => Promise<boolean>,
): Promise<SelectedPairContext> {
  let resumeUnits = [...request.resumeEvidence];
  let jobUnits = [...request.jobEvidence];
  let requirements = [...request.requirements];
  const coverage = request.sourceCoverage;
  while (hasMinimumContext(resumeUnits) && hasMinimumContext(jobUnits)) {
    const candidate: SelectedPairContext = {
      resumeUnits,
      jobUnits,
      requirements,
      messages: buildRecommendationMessages(
        resumeUnits,
        jobUnits,
        requirements,
      ),
      manifest: {
        omittedResumeUnits: coverage.totalResumeUnits - resumeUnits.length,
        omittedJobUnits: coverage.totalJobUnits - jobUnits.length,
        omittedRequirements: coverage.totalRequirements - requirements.length,
        selectedResumeUnitIds: resumeUnits.map((unit) => unit.id),
        selectedJobUnitIds: jobUnits.map((unit) => unit.id),
        selectedRequirementIds: requirements.map((unit) => unit.id),
      },
    };
    if (await fits(candidate)) return candidate;
    // [priority, index, side]: Python `max` over tuples, so ties pick the later index/side.
    const candidates: Array<[number, number, number]> = [];
    [resumeUnits, jobUnits].forEach((units, side) => {
      units.forEach((unit, index) => {
        if (
          hasMinimumContext([
            ...units.slice(0, index),
            ...units.slice(index + 1),
          ])
        )
          candidates.push([UNIT_PRIORITY[unit.kind], index, side]);
      });
    });
    requirements.forEach((requirement, index) =>
      candidates.push([REQUIREMENT_PRIORITY[requirement.priority], index, 2]),
    );
    if (candidates.length === 0) break;
    const [, index, side] = candidates.reduce((best, entry) =>
      entry[0] !== best[0]
        ? entry[0] > best[0]
          ? entry
          : best
        : entry[1] !== best[1]
          ? entry[1] > best[1]
            ? entry
            : best
          : entry[2] > best[2]
            ? entry
            : best,
    );
    if (side === 0) {
      resumeUnits = resumeUnits.filter((_, i) => i !== index);
    } else if (side === 1) {
      const removed = jobUnits[index]!;
      jobUnits = jobUnits.filter((_, i) => i !== index);
      requirements = requirements.filter(
        (item) => item.jobUnitId !== removed.id,
      );
    } else {
      requirements = requirements.filter((_, i) => i !== index);
    }
  }
  throw new AiClientError(
    'RECOMMENDATION_CONTEXT_TOO_LARGE',
    'Occupational evidence cannot fit the model context',
  );
}

/** Remote providers expose no tokenizer: ceil(UTF-8 bytes / 3), counting the schema. */
export function estimateRemoteTokens(
  messages: InferenceMessage[],
  schema?: Json,
): number {
  let bytes = messages.reduce(
    (sum, message) => sum + Buffer.byteLength(message.content, 'utf8'),
    0,
  );
  if (schema) bytes += Buffer.byteLength(JSON.stringify(schema), 'utf8');
  return Math.ceil(bytes / REMOTE_BYTES_PER_TOKEN);
}

export interface RecommendationGenerationOptions {
  request: RecommendationPairAssessmentRequest;
  maxNewTokens: number;
  /** See composeRecommendationProfile. */
  verification?: string | null;
  timeoutMs: number;
  /** Local tokenizer endpoint; identity proves count and generation use one model. */
  countTokens: (
    input: TokenCountInput,
  ) => Promise<{ tokens: number; identity: InferenceModelIdentity }>;
}

export interface RecommendationGeneration {
  plan: InferenceGenerationPlan;
  /** Turns the raw attempt output into a request-bound, source-validated response. */
  resolve(
    result: InferenceGenerationResult,
  ): RecommendationPairAssessmentResponse;
}

/**
 * One generation per pair. Each provider attempt rebuilds the prompt for its
 * own budget; the context manifest and profile that are reported always belong
 * to the attempt that actually produced the accepted output.
 */
export function createRecommendationGeneration(
  options: RecommendationGenerationOptions,
): RecommendationGeneration {
  const { request } = options;
  const attempts = new Map<
    InferenceTarget,
    {
      identity: InferenceModelIdentity;
      profile: RecommendationLlmProfile;
      context: SelectedPairContext;
    }
  >();
  const quotes = new Map<string, string[]>();
  const changed = () =>
    new AiClientError(
      'RECOMMENDATION_LLM_PROFILE_CHANGED',
      'Recommendation model identity changed during generation',
    );
  const plan: InferenceGenerationPlan = {
    purpose: 'recommendation',
    buildRequest: async (target, identity, remainingMs) => {
      const profile = composeRecommendationProfile(
        identity,
        options.maxNewTokens,
        options.verification ?? null,
      );
      const context = await selectPairContext(request, async (candidate) => {
        let tokens: number;
        if (target === 'local') {
          const counted = await options.countTokens({
            target,
            purpose: 'recommendation',
            messages: candidate.messages,
          });
          // A token count under another model identity is not a budget for this one.
          if (
            recommendationHash(counted.identity) !==
            recommendationHash(identity)
          )
            throw changed();
          tokens = counted.tokens;
        } else {
          tokens = estimateRemoteTokens(
            candidate.messages,
            buildGeneratedSchema(candidate, quotes, true),
          );
        }
        return tokens + profile.maxNewTokens <= profile.maxContextLength;
      });
      if (remainingMs <= 0)
        throw new AiClientError('LLM_TIMEOUT', 'LLM inference timed out');
      attempts.set(target, { identity, profile, context });
      const attempt: InferenceAttemptRequest = {
        messages: context.messages,
        jsonSchema: buildGeneratedSchema(context, quotes, target !== 'local'),
        maxNewTokens: profile.maxNewTokens,
        temperature: 0,
        timeoutMs: Math.min(remainingMs, options.timeoutMs),
      };
      return attempt;
    },
  };
  return {
    plan,
    resolve(result) {
      const attempt = attempts.get(result.target);
      if (!attempt) throw invalidOutput('Assessment attempt is unknown');
      if (result.finishReason === 'timeout')
        throw new AiClientError('LLM_TIMEOUT', 'LLM inference timed out');
      // Anything other than a natural stop is a truncated, not a complete, document.
      if (result.finishReason !== 'stop')
        throw invalidOutput('LLM output did not complete');
      if (
        recommendationHash(result.identity) !==
        recommendationHash(attempt.identity)
      )
        throw changed();
      const { context } = attempt;
      const assessment = parseGeneratedAssessment(
        parseGeneratedJson(result.text),
        context,
      );
      validateGeneratedAssessment(assessment, context);
      const { manifest } = context;
      return {
        version: '1',
        resumeParseRunId: request.resumeParseRunId,
        jobVersionId: request.jobVersionId,
        inputHash: request.inputHash,
        profile: attempt.profile,
        role: assessment.role,
        responsibilities: assessment.responsibilities,
        domain: assessment.domain,
        // Requirement order is source-derived, never model-derived.
        requirements: assessment.requirements,
        context: manifest,
        warnings:
          manifest.omittedResumeUnits ||
          manifest.omittedJobUnits ||
          manifest.omittedRequirements
            ? ['RECOMMENDATION_CONTEXT_OMITTED']
            : [],
      };
    },
  };
}
