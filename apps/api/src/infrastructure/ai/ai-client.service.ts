import { createHash, randomUUID } from 'node:crypto';
import type {
  AiRequestMetadata,
  EmbeddingProfileIdentity,
  EmbeddingRequest,
  EmbeddingResponse,
  JobIntelligenceV1Request,
  JobIntelligenceV1Response,
  ResumeIntelligenceV2Request,
  ResumeIntelligenceV2Response,
  SemanticMatchRequest,
  SemanticMatchResponse,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRequestId } from '../../common/request-context';
import { AiClientError } from './ai-client.error';
import type {
  ExtractResumeTextInput,
  ExtractResumeTextResponse,
} from './dto/extract-resume-text.dto';
import type {
  ExtractResumeSkillsInput,
  ExtractResumeSkillsResponse,
} from './dto/extract-resume-skills.dto';
import type {
  ExtractResumeExperiencesInput,
  ExtractResumeExperiencesResponse,
} from './dto/extract-resume-experiences.dto';
import type {
  ExtractResumeEducationsInput,
  ExtractResumeEducationsResponse,
} from './dto/extract-resume-educations.dto';

@Injectable()
export class AiClientService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(configService: ConfigService) {
    this.baseUrl = configService
      .getOrThrow<string>('ai.baseUrl')
      .replace(/\/+$/, '');
    this.timeoutMs = configService.getOrThrow<number>('ai.timeoutMs');
  }

  async checkReady(metadata?: AiRequestMetadata): Promise<void> {
    const payload = await this.request('/ready', { method: 'GET' }, metadata);
    if (
      !payload ||
      typeof payload !== 'object' ||
      (payload as Record<string, unknown>).status !== 'ready'
    )
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid readiness response',
      );
  }

  async extractResumeText(
    input: ExtractResumeTextInput,
    metadata?: AiRequestMetadata,
  ): Promise<ExtractResumeTextResponse> {
    const form = new FormData();
    form.append(
      'file',
      new Blob([Uint8Array.from(input.file)], { type: input.contentType }),
      input.filename,
    );
    const payload = await this.request(
      '/v1/resume/extract-text',
      { method: 'POST', body: form },
      metadata,
    );

    if (!this.isExtractResumeTextResponse(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid resume text extraction response',
      );

    return payload;
  }

  async extractResumeSkills(
    input: ExtractResumeSkillsInput,
    metadata?: AiRequestMetadata,
  ): Promise<ExtractResumeSkillsResponse> {
    const payload = await this.postJson(
      '/v1/resume/extract-skills',
      input,
      metadata,
    );

    if (!this.isExtractResumeSkillsResponse(payload)) {
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid resume skill extraction response',
      );
    }

    return payload;
  }

  async extractResumeExperiences(
    input: ExtractResumeExperiencesInput,
    metadata?: AiRequestMetadata,
  ): Promise<ExtractResumeExperiencesResponse> {
    const payload = await this.postJson(
      '/v1/resume/extract-experiences',
      input,
      metadata,
    );

    if (!this.isExtractResumeExperiencesResponse(payload)) {
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid resume experience extraction response',
      );
    }

    return payload;
  }

  async extractResumeEducations(
    input: ExtractResumeEducationsInput,
    metadata?: AiRequestMetadata,
  ): Promise<ExtractResumeEducationsResponse> {
    const payload = await this.postJson(
      '/v1/resume/extract-educations',
      input,
      metadata,
    );

    if (!this.isExtractResumeEducationsResponse(payload)) {
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid resume education extraction response',
      );
    }

    return payload;
  }

  async extractResumeIntelligence(
    input: ResumeIntelligenceV2Request,
    metadata?: AiRequestMetadata,
  ): Promise<ResumeIntelligenceV2Response> {
    const payload = await this.postJson(
      '/v2/resume/intelligence',
      input,
      metadata,
    );
    if (!this.isResumeIntelligenceResponse(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid resume intelligence response',
      );
    return payload;
  }

  async extractJobIntelligence(
    input: JobIntelligenceV1Request,
    metadata?: AiRequestMetadata,
  ): Promise<JobIntelligenceV1Response> {
    const payload = await this.postJson(
      '/v2/job/intelligence',
      input,
      metadata,
    );
    if (!this.isJobIntelligenceResponse(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid job intelligence response',
      );
    return payload;
  }

  async embed(
    input: EmbeddingRequest,
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingResponse> {
    const payload = await this.postJson('/v2/embeddings', input, metadata);
    if (!this.isEmbeddingResponse(payload, input))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid embedding response',
      );
    return payload;
  }

  async getEmbeddingProfile(
    metadata?: AiRequestMetadata,
  ): Promise<EmbeddingProfileIdentity> {
    const payload = await this.request(
      '/v2/embeddings/profile',
      { method: 'GET' },
      metadata,
    );
    if (!this.isEmbeddingProfileIdentity(payload))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid embedding profile response',
      );
    return payload as EmbeddingProfileIdentity;
  }

  async semanticMatch(
    input: SemanticMatchRequest,
    metadata?: AiRequestMetadata,
  ): Promise<SemanticMatchResponse> {
    const payload = await this.postJson(
      '/v2/matching/semantic',
      input,
      metadata,
    );
    if (!this.isSemanticMatchResponse(payload, input))
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        'AI service returned an invalid semantic matching response',
      );
    return payload;
  }

  private isExtractResumeExperiencesResponse(
    value: unknown,
  ): value is ExtractResumeExperiencesResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;

    if (!Array.isArray(result.experiences) || !Array.isArray(result.warnings))
      return false;
    if (!result.warnings.every((warning) => typeof warning === 'string'))
      return false;

    return result.experiences.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const experience = item as Record<string, unknown>;

      return (
        (typeof experience.companyName === 'string' ||
          experience.companyName === null) &&
        (typeof experience.jobTitle === 'string' ||
          experience.jobTitle === null) &&
        this.isIsoDate(experience.startDate) &&
        (experience.endDate === null || this.isIsoDate(experience.endDate)) &&
        typeof experience.isCurrent === 'boolean' &&
        (typeof experience.description === 'string' ||
          experience.description === null) &&
        typeof experience.experienceMonths === 'number' &&
        Number.isInteger(experience.experienceMonths) &&
        experience.experienceMonths >= 0 &&
        typeof experience.ordinal === 'number' &&
        Number.isInteger(experience.ordinal) &&
        experience.ordinal >= 0 &&
        typeof experience.confidence === 'number' &&
        Number.isFinite(experience.confidence) &&
        experience.confidence >= 0 &&
        experience.confidence <= 1
      );
    });
  }

  private isIsoDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return false;

    const date = new Date(`${value}T00:00:00.000Z`);

    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }

  private isExtractResumeTextResponse(
    value: unknown,
  ): value is ExtractResumeTextResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    return (
      typeof result.text === 'string' &&
      typeof result.pageCount === 'number' &&
      Number.isInteger(result.pageCount) &&
      typeof result.textLength === 'number' &&
      Number.isInteger(result.textLength) &&
      Array.isArray(result.warnings) &&
      result.warnings.every((warning) => typeof warning === 'string')
    );
  }

  private readErrorDetail(payload: unknown): { code: string; message: string } {
    if (!payload || typeof payload !== 'object')
      return { code: 'AI_SERVICE_ERROR', message: 'AI service request failed' };
    const detail = (payload as Record<string, unknown>).detail;
    if (!detail || typeof detail !== 'object')
      return { code: 'AI_SERVICE_ERROR', message: 'AI service request failed' };
    const record = detail as Record<string, unknown>;
    return {
      code: typeof record.code === 'string' ? record.code : 'AI_SERVICE_ERROR',
      message:
        typeof record.message === 'string'
          ? record.message
          : 'AI service request failed',
    };
  }

  private async postJson(
    path: string,
    body: unknown,
    metadata?: AiRequestMetadata,
  ): Promise<unknown> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      metadata,
    );
  }

  private async request(
    path: string,
    init: RequestInit,
    metadata?: AiRequestMetadata,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers = new Headers(init.headers);
    if (!headers.has('x-request-id'))
      headers.set(
        'x-request-id',
        metadata?.requestId ?? getRequestId() ?? randomUUID(),
      );

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const detail = this.readErrorDetail(payload);
        throw new AiClientError(detail.code, detail.message, response.status);
      }

      return payload;
    } catch (error) {
      if (error instanceof AiClientError) throw error;
      if (error instanceof Error && error.name === 'AbortError')
        throw new AiClientError(
          'AI_TIMEOUT',
          `AI service request timed out after ${this.timeoutMs}ms`,
        );
      throw new AiClientError(
        'AI_UNAVAILABLE',
        error instanceof Error ? error.message : 'AI service is unavailable',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private isExtractResumeSkillsResponse(
    value: unknown,
  ): value is ExtractResumeSkillsResponse {
    if (!value || typeof value !== 'object') return false;

    const result = value as Record<string, unknown>;
    if (!Array.isArray(result.skills)) return false;

    return result.skills.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const skill = item as Record<string, unknown>;

      return (
        typeof skill.skillId === 'string' &&
        typeof skill.matchedText === 'string' &&
        typeof skill.evidenceText === 'string' &&
        typeof skill.confidence === 'number' &&
        Number.isFinite(skill.confidence) &&
        skill.confidence >= 0 &&
        skill.confidence <= 1
      );
    });
  }

  private isExtractResumeEducationsResponse(
    value: unknown,
  ): value is ExtractResumeEducationsResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;

    if (!Array.isArray(result.educations) || !Array.isArray(result.warnings))
      return false;
    if (!result.warnings.every((warning) => typeof warning === 'string'))
      return false;

    return result.educations.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const education = item as Record<string, unknown>;

      return (
        (typeof education.institutionName === 'string' ||
          education.institutionName === null) &&
        (typeof education.degree === 'string' || education.degree === null) &&
        (typeof education.fieldOfStudy === 'string' ||
          education.fieldOfStudy === null) &&
        (education.startDate === null || this.isIsoDate(education.startDate)) &&
        (education.endDate === null || this.isIsoDate(education.endDate)) &&
        (typeof education.description === 'string' ||
          education.description === null) &&
        typeof education.ordinal === 'number' &&
        Number.isInteger(education.ordinal) &&
        education.ordinal >= 0 &&
        typeof education.confidence === 'number' &&
        Number.isFinite(education.confidence) &&
        education.confidence >= 0 &&
        education.confidence <= 1
      );
    });
  }

  private isResumeIntelligenceResponse(
    value: unknown,
  ): value is ResumeIntelligenceV2Response {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    const summary = result.experienceSummary;
    if (
      result.version !== '2' ||
      (typeof result.detectedLanguage !== 'string' &&
        result.detectedLanguage !== null) ||
      !Array.isArray(result.sections) ||
      !Array.isArray(result.skills) ||
      !Array.isArray(result.experiences) ||
      !Array.isArray(result.educations) ||
      !Array.isArray(result.warnings) ||
      !result.warnings.every((warning) => typeof warning === 'string') ||
      !summary ||
      typeof summary !== 'object'
    )
      return false;

    const experienceSummary = summary as Record<string, unknown>;
    if (
      !this.isNonNegativeInteger(experienceSummary.summedMonths) ||
      !this.isNonNegativeInteger(experienceSummary.uniqueMonths)
    )
      return false;
    if (!this.isExtractResumeSkillsResponse({ skills: result.skills }))
      return false;
    if (
      !this.isExtractResumeExperiencesResponse({
        experiences: result.experiences,
        warnings: [],
      })
    )
      return false;
    if (
      !this.isExtractResumeEducationsResponse({
        educations: result.educations,
        warnings: [],
      })
    )
      return false;

    if (
      !result.experiences.every((item) => {
        const experience = item as Record<string, unknown>;
        return (
          Array.isArray(experience.responsibilities) &&
          experience.responsibilities.every(
            (responsibility) => typeof responsibility === 'string',
          ) &&
          typeof experience.rawDateRange === 'string'
        );
      })
    )
      return false;

    return result.sections.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const section = item as Record<string, unknown>;
      return (
        typeof section.code === 'string' &&
        (typeof section.title === 'string' || section.title === null) &&
        typeof section.text === 'string' &&
        Array.isArray(section.evidence) &&
        section.evidence.every((evidence) => {
          if (!evidence || typeof evidence !== 'object') return false;
          const span = evidence as Record<string, unknown>;
          return (
            typeof span.text === 'string' &&
            this.isNullableNonNegativeInteger(span.start) &&
            this.isNullableNonNegativeInteger(span.end) &&
            this.isNullableNonNegativeInteger(span.page)
          );
        })
      );
    });
  }

  private isJobIntelligenceResponse(
    value: unknown,
  ): value is JobIntelligenceV1Response {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    if (
      result.version !== '1' ||
      (typeof result.detectedLanguage !== 'string' &&
        result.detectedLanguage !== null) ||
      !Array.isArray(result.skills) ||
      !Array.isArray(result.textRequirements) ||
      !Array.isArray(result.warnings) ||
      !result.warnings.every((warning) => typeof warning === 'string')
    )
      return false;

    if (
      !result.skills.every((item) => {
        if (!item || typeof item !== 'object') return false;
        const skill = item as Record<string, unknown>;
        return (
          typeof skill.skillId === 'string' &&
          typeof skill.matchedText === 'string' &&
          this.isJobPriority(skill.priority) &&
          this.isJobEvidence(skill.evidence) &&
          this.isConfidence(skill.confidence)
        );
      })
    )
      return false;

    if (result.experience !== null) {
      if (!result.experience || typeof result.experience !== 'object')
        return false;
      const experience = result.experience as Record<string, unknown>;
      if (
        !this.isNonNegativeInteger(experience.minMonths) ||
        (experience.maxMonths !== null &&
          !this.isNonNegativeInteger(experience.maxMonths)) ||
        (typeof experience.maxMonths === 'number' &&
          experience.maxMonths < experience.minMonths) ||
        !this.isJobPriority(experience.priority) ||
        !this.isJobEvidence(experience.evidence) ||
        !this.isConfidence(experience.confidence)
      )
        return false;
    }

    if (result.education !== null) {
      if (!result.education || typeof result.education !== 'object')
        return false;
      const education = result.education as Record<string, unknown>;
      if (
        ![
          'HIGH_SCHOOL',
          'ASSOCIATE',
          'BACHELOR',
          'MASTER',
          'DOCTORATE',
        ].includes(
          typeof education.minimumDegree === 'string'
            ? education.minimumDegree
            : '',
        ) ||
        typeof education.rawDegree !== 'string' ||
        !this.isJobPriority(education.priority) ||
        !this.isJobEvidence(education.evidence) ||
        !this.isConfidence(education.confidence)
      )
        return false;
    }

    return result.textRequirements.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const requirement = item as Record<string, unknown>;
      return (
        ['RESPONSIBILITY', 'DOMAIN', 'UNMAPPED'].includes(
          typeof requirement.kind === 'string' ? requirement.kind : '',
        ) &&
        typeof requirement.text === 'string' &&
        this.isJobPriority(requirement.priority) &&
        this.isJobEvidence(requirement.evidence) &&
        this.isConfidence(requirement.confidence)
      );
    });
  }

  private isEmbeddingResponse(
    value: unknown,
    request: EmbeddingRequest,
  ): value is EmbeddingResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    const profile = result.profile;
    const expectedTask = request.task ?? 'generic';
    if (
      result.task !== expectedTask ||
      !profile ||
      typeof profile !== 'object' ||
      !Array.isArray(result.embeddings) ||
      result.embeddings.length !== request.texts.length
    )
      return false;

    if (!this.isEmbeddingProfileIdentity(profile)) return false;
    const identity = profile as Record<string, unknown>;

    return result.embeddings.every((item, index) => {
      if (!item || typeof item !== 'object') return false;
      const embedding = item as Record<string, unknown>;
      const text = request.texts[index];
      if (text === undefined) return false;
      return (
        this.isSha256(embedding.inputHash) &&
        embedding.inputHash === this.sha256(text) &&
        Array.isArray(embedding.vector) &&
        embedding.vector.length === identity.outputDimension &&
        embedding.vector.every(
          (component) =>
            typeof component === 'number' && Number.isFinite(component),
        )
      );
    });
  }

  private isSemanticMatchResponse(
    value: unknown,
    request: SemanticMatchRequest,
  ): value is SemanticMatchResponse {
    if (!value || typeof value !== 'object') return false;
    const result = value as Record<string, unknown>;
    if (!this.isEmbeddingProfileIdentity(result.profile)) return false;
    if (!result.thresholds || typeof result.thresholds !== 'object')
      return false;
    const thresholds = result.thresholds as Record<string, unknown>;
    const expectedMatched = request.matchedThreshold;
    const expectedPartial = request.partialThreshold;
    if (
      thresholds.matched !== expectedMatched ||
      thresholds.partial !== expectedPartial
    )
      return false;
    if (
      !Array.isArray(result.results) ||
      result.results.length !== request.requirements.length
    )
      return false;

    const requirementById = new Map(
      request.requirements.map((item) => [item.id, item] as const),
    );
    const evidenceById = new Map(
      request.evidence.map((item) => [item.id, item] as const),
    );
    const seen = new Set<string>();
    return result.results.every((item) => {
      if (!item || typeof item !== 'object') return false;
      const match = item as Record<string, unknown>;
      if (
        typeof match.requirementId !== 'string' ||
        !requirementById.has(match.requirementId) ||
        seen.has(match.requirementId) ||
        !this.isSha256(match.requirementInputHash) ||
        !['MATCHED', 'PARTIAL', 'UNKNOWN', 'MISSING'].includes(
          typeof match.status === 'string' ? match.status : '',
        )
      )
        return false;
      const requirement = requirementById.get(match.requirementId);
      if (
        !requirement ||
        match.requirementInputHash !== this.sha256(requirement.text)
      )
        return false;
      seen.add(match.requirementId);
      if (match.similarity === null) {
        return (
          match.status === 'UNKNOWN' &&
          match.normalizedScore === null &&
          match.evidence === null
        );
      }
      if (
        typeof match.similarity !== 'number' ||
        !Number.isFinite(match.similarity) ||
        match.similarity < -1 ||
        match.similarity > 1 ||
        typeof match.normalizedScore !== 'number' ||
        !Number.isFinite(match.normalizedScore) ||
        match.normalizedScore < 0 ||
        match.normalizedScore > 100 ||
        !match.evidence ||
        typeof match.evidence !== 'object'
      )
        return false;
      const evidence = match.evidence as Record<string, unknown>;
      const source =
        typeof evidence.id === 'string'
          ? evidenceById.get(evidence.id)
          : undefined;
      return (
        !!source &&
        evidence.text === source.text &&
        evidence.kind === source.kind &&
        this.isSha256(evidence.inputHash) &&
        evidence.inputHash === this.sha256(source.text)
      );
    });
  }

  private isEmbeddingProfileIdentity(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const identity = value as Record<string, unknown>;
    return (
      typeof identity.provider === 'string' &&
      typeof identity.model === 'string' &&
      typeof identity.revision === 'string' &&
      typeof identity.device === 'string' &&
      typeof identity.dtype === 'string' &&
      this.isPositiveInteger(identity.outputDimension) &&
      this.isPositiveInteger(identity.maxLength) &&
      typeof identity.normalized === 'boolean' &&
      this.isSha256(identity.configHash)
    );
  }

  private isJobPriority(value: unknown): boolean {
    return ['REQUIRED', 'PREFERRED', 'UNSPECIFIED'].includes(
      typeof value === 'string' ? value : '',
    );
  }

  private isJobEvidence(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const evidence = value as Record<string, unknown>;
    return (
      [
        'TITLE',
        'SUMMARY',
        'DESCRIPTION',
        'REQUIREMENTS',
        'RESPONSIBILITIES',
      ].includes(
        typeof evidence.sourceField === 'string' ? evidence.sourceField : '',
      ) && typeof evidence.text === 'string'
    );
  }

  private isConfidence(value: unknown): value is number {
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 1
    );
  }

  private isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
  }

  private isPositiveInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0;
  }

  private isSha256(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  private isNullableNonNegativeInteger(value: unknown): value is number | null {
    return value === null || this.isNonNegativeInteger(value);
  }
}
