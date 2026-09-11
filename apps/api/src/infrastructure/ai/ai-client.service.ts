import { randomUUID } from 'node:crypto';
import type {
  AiRequestMetadata,
  ResumeIntelligenceV2Request,
  ResumeIntelligenceV2Response,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
      headers.set('x-request-id', metadata?.requestId ?? randomUUID());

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

  private isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
  }

  private isNullableNonNegativeInteger(value: unknown): value is number | null {
    return value === null || this.isNonNegativeInteger(value);
  }
}
