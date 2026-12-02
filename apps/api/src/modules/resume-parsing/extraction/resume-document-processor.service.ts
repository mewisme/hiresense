/**
 * Resume document processor: owns prompts, model calls, strict validation,
 * source grounding and profile construction (formerly the Python
 * `api/resume_intelligence.py` + `api/resume_profile.py` + the resume part of
 * `llm/runtime.py`). The caller only supplies text; PDFs are not handled here.
 */
import type {
  AiRequestMetadata,
  ResumeAnalysisPart,
  ResumeIntelligenceExperience,
  ResumeIntelligenceV2Response,
  ResumeProfile,
  ResumeProfileV2Request,
} from '@hiresense/types';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiLlmConfig } from '../../../config/ai.config';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import {
  AiInferenceService,
  isRemoteOutage,
} from '../../../infrastructure/ai/ai-inference.service';
import {
  estimateRemoteTokens,
  utf8Length,
} from '../../../infrastructure/ai/inference-profile.util';
import { extractJsonObjectFromResponse } from '../../../infrastructure/ai/inference-json.util';
import type {
  InferenceAttemptRequest,
  InferenceGenerationPlan,
  InferenceModelIdentity,
  InferenceTarget,
  RemotePdfDocument,
} from '../../../infrastructure/ai/inference.types';
import { extractSkillDictionaryMatches } from '../../skills/skill-dictionary-matcher';
import { selectPromptSkills } from '../../skills/skill-prompt-shortlist';
import { summarizeResumeExperienceIntervals } from '../utils/resume-experience-summary.util';
import {
  ApiResumePartSchemas,
  mergeApiResumeParts,
  type ApiResumeParts,
  type ApiResumePartCode,
  ResumeIntelligenceResponseSchema,
  ResumeProfileRequestSchema,
  ResumeProfileSchema,
  type ProfileSectionCode,
} from './resume-document.schema';
import { extractResumeEducations } from './resume-education';
import { extractResumeExperiences } from './resume-experience';
import {
  buildResponseFromLlm,
  buildResponseFromRuleBased,
  createGroundingSource,
  WARNING_LLM_FAILED,
  WARNING_LLM_NOT_READY,
  type IntelligenceBuild,
} from './resume-grounding';
import {
  ResumeSkillVerifier,
  WARNING_SKILL_CLAIM_DROPPED,
  WARNING_SKILL_VERIFICATION_UNAVAILABLE,
} from './resume-skill-verifier.service';
import { buildProfile } from './resume-profile-builder';
import { LayoutQuoteIndex } from './source-text.util';
import { RESUME_MAX_FILE_SIZE_BYTES } from '../../resumes/utils/resume-file.util';
import { normalizeResumeName } from '../../resumes/utils/resume-name.util';
import {
  buildApiResumePartPrompts,
  buildLocalResumePrompt,
  buildProfileSectionPrompt,
  type ApiPartPrompt,
  type BuiltPrompt,
} from './resume-prompts';
import { extractResumeIntelligence } from './resume-rule-intelligence';

export interface ResumeDocumentResult {
  intelligence: ResumeIntelligenceV2Response;
  /** Null when only the minimal rule fallback could run. */
  profile: ResumeProfile | null;
  /** Model-suggested CV label; null when absent, unusable or rule-only. */
  suggestedName: string | null;
  /** Internal metadata; never part of a product view. */
  inference: { llm: InferenceModelIdentity[] };
}

interface DocumentExtraction {
  data: Record<string, unknown>;
  /** True when the remote full-document contract produced the data. */
  fullApi: boolean;
  identity: InferenceModelIdentity;
}

export type ResumeAnalysisPartCounts = Partial<
  Record<ResumeAnalysisPart, number>
>;

export type ResumeExtractionProgress = (
  fraction: number,
  completedParts: ResumeAnalysisPart[],
  counts: ResumeAnalysisPartCounts,
) => void;

/** Which product-visible analysis part each remote call feeds. */
const ANALYSIS_PART_OF: Record<ApiResumePartCode, ResumeAnalysisPart> = {
  structure: 'STRUCTURE',
  experiences: 'EXPERIENCE',
  skills: 'SKILLS',
  listedSkills: 'SKILLS',
  profileCore: 'PROFILE',
  profileExtra: 'EXTRA',
};

type ApiPartResult = {
  [K in ApiResumePartCode]: {
    part: K;
    data: ApiResumeParts[K];
    identity: InferenceModelIdentity;
  };
}[ApiResumePartCode];

/** Items a finished call found, for the product-level progress details. */
function countFound(result: ApiPartResult): number {
  switch (result.part) {
    case 'structure':
      return result.data.educations.length;
    case 'experiences':
      return result.data.experiences.length;
    case 'skills':
      return result.data.skills.length;
    case 'profileCore':
      return (
        result.data.profile.languages.length +
        result.data.profile.certifications.length
      );
    case 'profileExtra':
      return result.data.profile.projects.length;
    case 'listedSkills':
      return 0;
  }
}

/** Validated data of every result for one part (skills may have several). */
function partData<K extends ApiResumePartCode>(
  results: readonly ApiPartResult[],
  code: K,
): ApiResumeParts[K][] {
  // `part` is the discriminant, so matching results carry exactly this shape.
  return results
    .filter((result) => result.part === code)
    .map((result) => result.data as ApiResumeParts[K]);
}

const API_MESSAGES = {
  AI_TIMEOUT: 'Resume extraction API timed out',
  AI_UNAVAILABLE: 'Resume extraction API is unavailable',
  AI_INVALID_REQUEST: 'Resume exceeds the configured API context',
  AI_INVALID_RESPONSE: 'Resume extraction API returned an invalid document',
} as const;

const UNAVAILABLE_CODES = new Set([
  'AI_UNAVAILABLE',
  'LLM_BUSY',
  'LLM_RUNTIME_LOADING',
  'LLM_MODEL_LOAD_FAILED',
  'LLM_GENERATION_FAILED',
  'LLM_DISABLED',
]);

/** Product-facing error for a failed remote-only document extraction. */
function toApiError(code: string): AiClientError {
  let mapped: keyof typeof API_MESSAGES;
  let status: number;
  if (code.endsWith('CONTEXT_TOO_LARGE') || code === 'AI_INVALID_REQUEST') {
    mapped = 'AI_INVALID_REQUEST';
    status = 422;
  } else if (code === 'AI_TIMEOUT' || code === 'LLM_TIMEOUT') {
    mapped = 'AI_TIMEOUT';
    status = 503;
  } else if (UNAVAILABLE_CODES.has(code)) {
    mapped = 'AI_UNAVAILABLE';
    status = 503;
  } else {
    mapped = 'AI_INVALID_RESPONSE';
    status = 502;
  }
  return new AiClientError(mapped, API_MESSAGES[mapped], status);
}

/** The uploaded PDF the worker already read; never part of the shared request. */
export interface ResumePdfSource {
  file: Buffer;
  pageCount: number;
}

/** One shared base64 attachment for every remote part call of a CV. */
function toRemotePdfDocument(
  text: string,
  pdf: ResumePdfSource,
): RemotePdfDocument {
  if (
    pdf.file.length === 0 ||
    pdf.file.length > RESUME_MAX_FILE_SIZE_BYTES ||
    pdf.file.subarray(0, 5).toString('latin1') !== '%PDF-' ||
    !Number.isInteger(pdf.pageCount) ||
    pdf.pageCount <= 0
  )
    throw new AiClientError(
      'AI_INVALID_REQUEST',
      'Resume PDF input is invalid',
      422,
    );
  return {
    filename: 'resume.pdf',
    mediaType: 'application/pdf',
    base64Data: pdf.file.toString('base64'),
    pageCount: pdf.pageCount,
    sourceTextTokens: estimateRemoteTokens(utf8Length(text)),
  };
}

function errorCode(error: unknown): string {
  return error instanceof AiClientError ? error.code : 'LLM_INVALID_OUTPUT';
}

@Injectable()
export class ResumeDocumentProcessor {
  private readonly logger = new Logger(ResumeDocumentProcessor.name);
  private readonly llm: AiLlmConfig;

  constructor(
    configService: ConfigService,
    private readonly inference: AiInferenceService,
    private readonly skillVerifier: ResumeSkillVerifier,
  ) {
    this.llm = configService.getOrThrow<AiLlmConfig>('ai.llm');
  }

  async process(
    input: ResumeProfileV2Request,
    pdf: ResumePdfSource,
    metadata?: AiRequestMetadata,
    /** Fraction (0..1) of the remote calls finished plus the finished analysis parts. */
    onProgress?: ResumeExtractionProgress,
  ): Promise<ResumeDocumentResult> {
    const parsed = ResumeProfileRequestSchema.safeParse(input);
    if (!parsed.success) {
      this.logger.warn(
        `Resume extraction request rejected: ${parsed.error.issues
          .slice(0, 5)
          .map((issue) => `${issue.path.join('.')}:${issue.code}`)
          .join(', ')}`,
      );
      throw new AiClientError(
        'AI_INVALID_REQUEST',
        'Resume extraction request is invalid',
        422,
      );
    }
    const request = parsed.data as ResumeProfileV2Request;
    try {
      return await this.processDocument(request, pdf, metadata, onProgress);
    } catch (error) {
      const code = errorCode(error);
      if (
        !(error instanceof AiClientError) ||
        (code !== 'AI_UNAVAILABLE' && code !== 'AI_TIMEOUT')
      )
        throw error;
      return this.minimalFallback(request);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Main path                                                           */
  /* ------------------------------------------------------------------ */

  private async processDocument(
    request: ResumeProfileV2Request,
    pdf: ResumePdfSource,
    metadata?: AiRequestMetadata,
    onProgress?: ResumeExtractionProgress,
  ): Promise<ResumeDocumentResult> {
    const { text, referenceDate } = request;
    const source = createGroundingSource(text, referenceDate, request.skills);
    // The rule result is computed once: it is the response itself on the
    // fallback paths and the source of truth for grounding on the model path.
    const rule = extractResumeIntelligence(
      text,
      referenceDate,
      request.skills,
      request.aliases,
    );

    const route = this.inference.llmRoute();
    const remoteConfigured =
      this.llm.provider === 'openai-compatible' ||
      this.llm.provider === 'anthropic' ||
      (this.llm.provider === 'auto' &&
        !!this.llm.remote.baseUrl &&
        !!this.llm.remote.model);
    const apiOnly =
      this.llm.enabled && route.primary !== 'local' && route.fallback === null;
    const localReady = this.llm.enabled
      ? await this.isLlmReady(metadata)
      : false;

    const identities: InferenceModelIdentity[] = [];
    const warnings = [...rule.warnings];
    let build: IntelligenceBuild | null = null;
    let documentRanLocal = false;
    let layout: LayoutQuoteIndex | undefined;
    let suggestedName: string | null = null;

    if (this.llm.enabled && (localReady || remoteConfigured)) {
      try {
        const extraction = await this.extractDocument(
          request,
          pdf,
          metadata,
          onProgress,
        );
        const groundingLayout = extraction.fullApi
          ? new LayoutQuoteIndex(text)
          : undefined;
        build = buildResponseFromLlm(
          extraction.data,
          groundingLayout ? { ...source, layout: groundingLayout } : source,
          rule,
          extraction.fullApi,
        );
        layout = groundingLayout;
        suggestedName = normalizeResumeName(extraction.data.suggestedName);
        identities.push(extraction.identity);
        documentRanLocal = !extraction.fullApi;
      } catch (error) {
        const code = errorCode(error);
        this.logger.warn(
          `LLM extraction failed (${error instanceof Error ? error.name : 'Error'}, ${code})`,
        );
        if (apiOnly) throw toApiError(code);
        warnings.push(WARNING_LLM_FAILED);
      }
    } else if (this.llm.enabled) {
      warnings.push(WARNING_LLM_NOT_READY);
    }
    build ??= buildResponseFromRuleBased(rule, warnings, source);
    const verification = await this.skillVerifier.verify(
      build.response.skills,
      request.skills,
      text,
      metadata,
    );
    if (verification.dropped > 0 || verification.unavailable)
      build = {
        ...build,
        response: {
          ...build.response,
          skills: verification.skills,
          warnings: [
            ...build.response.warnings,
            verification.unavailable
              ? WARNING_SKILL_VERIFICATION_UNAVAILABLE
              : WARNING_SKILL_CLAIM_DROPPED,
          ],
        },
      };

    // Profile section passes only exist for the local-prompt/rule path.
    const sectionsAllowed =
      this.llm.enabled &&
      build.apiDocument === null &&
      (documentRanLocal || localReady);
    const contributed = new WeakMap<object, InferenceModelIdentity>();
    const profile = await buildProfile({
      request,
      text,
      offsets: source.offsets,
      build,
      extractSection: sectionsAllowed
        ? (code, windowText) =>
            this.extractProfileSection(code, windowText, contributed, metadata)
        : null,
      warnNotReady: this.llm.enabled && !sectionsAllowed,
      layout,
      onContribution: (data) => {
        const identity = contributed.get(data);
        if (identity) identities.push(identity);
      },
    });

    const intelligence = ResumeIntelligenceResponseSchema.parse(
      build.response,
    ) as ResumeIntelligenceV2Response;
    ResumeProfileSchema.parse(profile);
    return {
      intelligence,
      profile,
      suggestedName,
      inference: { llm: distinctIdentities(identities) },
    };
  }

  private async isLlmReady(metadata?: AiRequestMetadata): Promise<boolean> {
    try {
      return (await this.inference.getLlmProfile(metadata)).state === 'READY';
    } catch {
      return false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Model calls                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * One document extraction. A remote route fans the document out into
   * concurrent parts (wall time = slowest part); the local route keeps one
   * short-prompt generation. When the remote route has a local fallback and the
   * remote is unavailable, the cooldown flips the route and the local single
   * generation runs instead.
   */
  private async extractDocument(
    request: ResumeProfileV2Request,
    pdf: ResumePdfSource,
    metadata?: AiRequestMetadata,
    onProgress?: ResumeExtractionProgress,
  ): Promise<DocumentExtraction> {
    const route = this.inference.llmRoute();
    if (route.primary !== 'local') {
      try {
        return await this.extractRemoteParts(
          request,
          pdf,
          metadata,
          onProgress,
        );
      } catch (error) {
        if (!(route.fallback && isRemoteOutage(error))) throw error;
      }
    }
    return this.extractLocalDocument(request, metadata);
  }

  private async extractRemoteParts(
    request: ResumeProfileV2Request,
    pdf: ResumePdfSource,
    metadata?: AiRequestMetadata,
    onProgress?: ResumeExtractionProgress,
  ): Promise<DocumentExtraction> {
    const pdfDocument = toRemotePdfDocument(request.text, pdf);
    const prompts = buildApiResumePartPrompts(
      request.referenceDate,
      selectPromptSkills(request.text, request.skills, request.aliases),
    );
    // A product-level part is done once every call that feeds it has finished.
    const pending = new Map<ResumeAnalysisPart, number>();
    for (const prompt of prompts) {
      const group = ANALYSIS_PART_OF[prompt.part];
      pending.set(group, (pending.get(group) ?? 0) + 1);
    }
    const completed: ResumeAnalysisPart[] = [];
    const counts: ResumeAnalysisPartCounts = {};
    let finished = 0;
    const results = await Promise.all(
      prompts.map(async (prompt) => {
        const part = await this.runApiPart(prompt, pdfDocument, metadata);
        finished += 1;
        const group = ANALYSIS_PART_OF[prompt.part];
        counts[group] = (counts[group] ?? 0) + countFound(part);
        const left = (pending.get(group) ?? 1) - 1;
        pending.set(group, left);
        if (left === 0) completed.push(group);
        onProgress?.(finished / prompts.length, [...completed], { ...counts });
        return part;
      }),
    );
    const [structure] = partData(results, 'structure');
    const [experiences] = partData(results, 'experiences');
    const [profileCore] = partData(results, 'profileCore');
    const [profileExtra] = partData(results, 'profileExtra');
    const [listedSkills] = partData(results, 'listedSkills');
    // Each part passed its own strict schema, so the merge is valid by construction.
    const document = mergeApiResumeParts({
      structure,
      experiences,
      profileCore,
      profileExtra,
      listedSkills,
      skills: {
        skills: partData(results, 'skills').flatMap((chunk) => chunk.skills),
      },
    });
    return {
      data: document as unknown as Record<string, unknown>,
      fullApi: true,
      identity: results[0].identity,
    };
  }

  /** One remote part: generate, require a complete stop, validate its schema. */
  private async runApiPart(
    prompt: ApiPartPrompt,
    document: RemotePdfDocument,
    metadata?: AiRequestMetadata,
  ): Promise<ApiPartResult> {
    const plan: InferenceGenerationPlan = {
      purpose: 'resume',
      buildRequest: async (target, profile, remainingMs) => {
        // Parts only exist on the remote route; never replay one on local weights.
        if (target === 'local')
          throw new AiClientError(
            'AI_UNAVAILABLE',
            'Remote LLM is unavailable',
            503,
          );
        return this.finalizeRequest(
          target,
          profile,
          prompt,
          'resume',
          {
            maxNewTokens: this.llm.remote.maxTokens,
            temperature: this.llm.remote.temperature,
            timeoutMs: Math.floor(remainingMs),
          },
          'RESUME_DOCUMENT_CONTEXT_TOO_LARGE',
          metadata,
          document,
        );
      },
    };
    const result = await this.inference.generate(plan, metadata);
    if (
      result.finishReason === 'timeout' ||
      result.finishReason === 'cancelled'
    )
      throw new AiClientError('LLM_TIMEOUT', 'LLM inference timed out');
    if (result.finishReason !== 'stop')
      throw new AiClientError(
        'LLM_INVALID_OUTPUT',
        'Resume document output did not complete',
      );
    let data: Record<string, unknown>;
    try {
      data = extractJsonObjectFromResponse(result.text);
    } catch {
      throw new AiClientError(
        'LLM_INVALID_JSON',
        'LLM output is not a valid JSON object',
      );
    }
    const parsed = ApiResumePartSchemas[prompt.part].safeParse(data);
    if (!parsed.success)
      throw new AiClientError(
        'LLM_INVALID_OUTPUT',
        'Resume document output does not match its schema',
      );
    // `parsed.data` was validated by exactly this part's schema.
    return {
      part: prompt.part,
      data: parsed.data,
      identity: result.identity,
    } as ApiPartResult;
  }

  /** The local short-prompt document generation (quotes only, rule-merged). */
  private async extractLocalDocument(
    request: ResumeProfileV2Request,
    metadata?: AiRequestMetadata,
  ): Promise<DocumentExtraction> {
    const plan: InferenceGenerationPlan = {
      purpose: 'resume',
      buildRequest: async (target, profile, remainingMs) => {
        if (target !== 'local')
          throw new AiClientError(
            'AI_UNAVAILABLE',
            'Local LLM route expected',
            503,
          );
        const local = await this.inference.localLlmLimits(metadata);
        return this.finalizeRequest(
          target,
          profile,
          buildLocalResumePrompt(request.text, request.referenceDate),
          'resume',
          {
            maxNewTokens: local.maxNewTokens,
            temperature: local.temperature,
            timeoutMs: Math.floor(Math.min(local.timeoutMs, remainingMs)),
          },
          'LLM_CONTEXT_TOO_LARGE',
          metadata,
        );
      },
    };
    const result = await this.inference.generate(plan, metadata);
    if (
      result.finishReason === 'timeout' ||
      result.finishReason === 'cancelled'
    )
      throw new AiClientError('LLM_TIMEOUT', 'LLM inference timed out');
    if (result.finishReason !== 'stop')
      throw new AiClientError(
        'LLM_INVALID_OUTPUT',
        'Resume document output did not complete',
      );
    let data: Record<string, unknown>;
    try {
      data = extractJsonObjectFromResponse(result.text);
    } catch {
      throw new AiClientError(
        'LLM_INVALID_JSON',
        'LLM output is not a valid JSON object',
      );
    }
    return { data, fullApi: false, identity: result.identity };
  }

  private extractProfileSection(
    code: ProfileSectionCode,
    windowText: string,
    contributed: WeakMap<object, InferenceModelIdentity>,
    metadata?: AiRequestMetadata,
  ): Promise<unknown> {
    const plan: InferenceGenerationPlan = {
      purpose: 'profile',
      buildRequest: async (target, profile, remainingMs) => {
        const prompt = buildProfileSectionPrompt(code, windowText);
        const local = target === 'local';
        return this.finalizeRequest(
          target,
          profile,
          local ? prompt : { ...prompt, assistantPrefix: undefined },
          'profile',
          {
            maxNewTokens: this.llm.profileMaxNewTokens,
            temperature: 0,
            timeoutMs: local
              ? Math.floor(Math.min(this.llm.profileTimeoutMs, remainingMs))
              : Math.floor(remainingMs),
          },
          'LLM_CONTEXT_TOO_LARGE',
          metadata,
        );
      },
    };
    return this.runSection(plan, contributed, metadata);
  }

  private async runSection(
    plan: InferenceGenerationPlan,
    contributed: WeakMap<object, InferenceModelIdentity>,
    metadata?: AiRequestMetadata,
  ): Promise<unknown> {
    const result = await this.inference.generate(plan, metadata);
    if (result.finishReason !== 'stop')
      throw new AiClientError(
        'PAIR_ASSESSMENT_INVALID_OUTPUT',
        'LLM output did not complete',
      );
    let data: Record<string, unknown>;
    try {
      data = extractJsonObjectFromResponse(result.text);
    } catch {
      throw new AiClientError(
        'LLM_INVALID_JSON',
        'LLM output is not a valid JSON object',
      );
    }
    contributed.set(data, result.identity);
    return data;
  }

  /** Context-fit check, then the attempt request (prompt + budgets). */
  private async finalizeRequest(
    target: InferenceTarget,
    profile: InferenceModelIdentity,
    prompt: BuiltPrompt,
    purpose: 'resume' | 'profile',
    budget: { maxNewTokens: number; temperature: number; timeoutMs: number },
    tooLargeCode: string,
    metadata?: AiRequestMetadata,
    document?: RemotePdfDocument,
  ): Promise<InferenceAttemptRequest> {
    const counted = await this.inference.countTokens(
      {
        target,
        purpose,
        messages: prompt.messages,
        assistantPrefix: prompt.assistantPrefix,
        jsonSchema: prompt.jsonSchema,
        ...(document ? { document } : {}),
      },
      metadata,
    );
    if (counted.tokens + budget.maxNewTokens > profile.maxContextLength)
      throw new AiClientError(
        tooLargeCode,
        'Resume document exceeds the LLM context budget',
      );
    return {
      messages: prompt.messages,
      assistantPrefix: prompt.assistantPrefix,
      jsonSchema: prompt.jsonSchema,
      ...(document ? { document } : {}),
      ...budget,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Outer fallback (AI_UNAVAILABLE / AI_TIMEOUT)                         */
  /* ------------------------------------------------------------------ */

  /**
   * Pure rule fallback: skills, experiences and educations only, no profile.
   * Mirrors the former network-level v1 fallback without any network call.
   */
  private minimalFallback(
    request: ResumeProfileV2Request,
  ): ResumeDocumentResult {
    const { text, referenceDate } = request;
    const skills = extractSkillDictionaryMatches(
      text,
      request.skills,
      request.aliases,
    );
    const experienceResult = extractResumeExperiences(text, referenceDate);
    const educationResult = extractResumeEducations(text);
    const experiences: ResumeIntelligenceExperience[] =
      experienceResult.experiences.map((item) => ({
        companyName: item.companyName,
        jobTitle: item.jobTitle,
        employmentType: null,
        startDate: item.startDate,
        startDatePrecision: null,
        endDate: item.endDate,
        endDatePrecision: null,
        isCurrent: item.isCurrent,
        description: item.description,
        responsibilities: [],
        rawDateRange: '',
        experienceMonths: item.experienceMonths,
        ordinal: item.ordinal,
        confidence: item.confidence,
      }));
    const intelligence: ResumeIntelligenceV2Response = {
      version: '2',
      detectedLanguage: null,
      sections: [],
      skills: skills.map((item) => ({
        skillId: item.skillId,
        matchedText: item.matchedText,
        evidenceText: item.evidenceText,
        confidence: item.confidence,
      })),
      experiences,
      educations: educationResult.educations.map((item) => ({
        institutionName: item.institutionName,
        degree: item.degree,
        degreeLevel: null,
        fieldOfStudy: item.fieldOfStudy,
        rawDateRange: null,
        startDate: item.startDate,
        startDatePrecision: null,
        endDate: item.endDate,
        endDatePrecision: null,
        description: item.description,
        ordinal: item.ordinal,
        confidence: item.confidence,
      })),
      experienceSummary: summarizeResumeExperienceIntervals(
        experiences,
        referenceDate,
      ),
      warnings: [
        ...new Set([
          'V1_FALLBACK',
          ...skills.map(() => 'V1_SKILLS'),
          ...experienceResult.warnings,
          ...educationResult.warnings,
          'PROFILE_NOT_STORED',
        ]),
      ],
    };
    ResumeIntelligenceResponseSchema.parse(intelligence);
    return {
      intelligence,
      profile: null,
      suggestedName: null,
      inference: { llm: [] },
    };
  }
}

function distinctIdentities(
  identities: readonly InferenceModelIdentity[],
): InferenceModelIdentity[] {
  const seen = new Set<string>();
  const result: InferenceModelIdentity[] = [];
  for (const identity of identities) {
    const key = JSON.stringify(identity);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(identity);
  }
  return result;
}
