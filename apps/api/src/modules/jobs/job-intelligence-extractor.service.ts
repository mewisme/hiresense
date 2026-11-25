import type {
  JobIntelligenceV1Request,
  JobIntelligenceV1Response,
} from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { extractJobIntelligence } from './extraction/job-intelligence';
import {
  jobIntelligenceRequestSchema,
  jobIntelligenceResponseSchema,
} from './extraction/job-intelligence.schema';

/**
 * Deterministic CPU extraction of job requirements. It never calls a model,
 * the local AI service or a remote provider.
 */
@Injectable()
export class JobIntelligenceExtractorService {
  extract(input: JobIntelligenceV1Request): JobIntelligenceV1Response {
    const request = jobIntelligenceRequestSchema.safeParse(input);
    if (!request.success)
      throw new AiClientError(
        'JOB_INTELLIGENCE_INPUT_INVALID',
        'Job intelligence input is invalid',
      );
    const { skills, aliases, ...source } = request.data;
    const response = jobIntelligenceResponseSchema.safeParse(
      extractJobIntelligence(source, skills, aliases),
    );
    if (!response.success)
      throw new AiClientError(
        'JOB_INTELLIGENCE_OUTPUT_INVALID',
        'Job intelligence extractor produced an invalid result',
      );
    return response.data;
  }
}
