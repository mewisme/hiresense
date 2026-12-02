import type {
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
} from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { SystemOneClient } from '../../infrastructure/ai/system-one/system-one.client';
import {
  RecommendationRequirementVerifier,
  REQUIREMENT_VERIFICATION_VERSION,
} from './recommendation-requirement-verifier.service';

const request = {
  resumeEvidence: [
    {
      id: 'resume:1',
      kind: 'ROLE',
      sourceField: 'rawText',
      text: 'Backend Engineer',
    },
    {
      id: 'resume:2',
      kind: 'RESPONSIBILITY',
      sourceField: 'rawText',
      text: 'Built billing APIs in Go.',
    },
  ],
  requirements: [
    { id: 'req:a', text: 'Redis experience', jobUnitId: 'job:1' },
    { id: 'req:b', text: 'Go experience', jobUnitId: 'job:1' },
    { id: 'req:c', text: 'Kubernetes experience', jobUnitId: 'job:1' },
    { id: 'req:d', text: 'English', jobUnitId: 'job:1' },
  ],
} as unknown as RecommendationPairAssessmentRequest;

function citation(source: 'RESUME' | 'JOB', unitId: string) {
  return { source, unitId, quote: 'q' };
}

function assessment(): RecommendationPairAssessmentResponse {
  return {
    warnings: [],
    requirements: [
      {
        requirementId: 'req:a',
        status: 'SUPPORTED',
        citations: [citation('RESUME', 'resume:1'), citation('JOB', 'job:1')],
      },
      {
        requirementId: 'req:b',
        status: 'PARTIAL',
        citations: [citation('RESUME', 'resume:2'), citation('JOB', 'job:1')],
      },
      {
        requirementId: 'req:c',
        status: 'SUPPORTED',
        citations: [citation('RESUME', 'resume:1'), citation('JOB', 'job:1')],
      },
      { requirementId: 'req:d', status: 'NOT_EVIDENCED', citations: [] },
    ],
  } as unknown as RecommendationPairAssessmentResponse;
}

function client(
  answerFor: (state: { requirement: string }) => {
    choice: string;
    confidence: number;
  },
  enabled = true,
) {
  const ask = jest.fn(async (state: unknown) => ({
    model: 'jev-1.14.0',
    answers: {
      support: {
        type: 'choice' as const,
        ...answerFor(state as { requirement: string }),
      },
    },
  }));
  const systemOne = {
    enabled,
    settings: {
      model: 'jev-1.14.0',
      requirementUnsupportedConfidence: 0.8,
    },
    ask,
  } as unknown as SystemOneClient;
  return { ask, verifier: new RecommendationRequirementVerifier(systemOne) };
}

describe('RecommendationRequirementVerifier', () => {
  it('downgrades only confidently unsupported cited judgments and records it', async () => {
    const { ask, verifier } = client((state) =>
      state.requirement === 'Redis experience'
        ? { choice: 'NOT_EVIDENCED', confidence: 0.93 }
        : state.requirement === 'Kubernetes experience'
          ? { choice: 'NOT_EVIDENCED', confidence: 0.6 }
          : { choice: 'PARTIAL', confidence: 0.9 },
    );
    const input = assessment();
    const result = await verifier.verify(input, request);
    expect(result.requirements.map((item) => item.status)).toEqual([
      'NOT_EVIDENCED',
      'PARTIAL',
      'SUPPORTED',
      'NOT_EVIDENCED',
    ]);
    expect(result.requirements[0]!.citations).toEqual([]);
    expect(result.requirements[1]).toBe(input.requirements[1]);
    expect(result.warnings).toEqual(['RECOMMENDATION_CITATION_UNSUPPORTED:1']);
    // The requirement without a cited fact is never sent to the verifier.
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('sends the requirement and the cited resume unit text, never a quote alone', async () => {
    const { ask, verifier } = client(() => ({
      choice: 'SUPPORTED',
      confidence: 0.99,
    }));
    await verifier.verify(assessment(), request);
    expect(ask.mock.calls.map(([state]) => state)).toContainEqual({
      requirement: 'Go experience',
      resume_evidence: 'Built billing APIs in Go.',
    });
  });

  it('never upgrades a judgment, whatever the verifier answers', async () => {
    const { verifier } = client(() => ({
      choice: 'SUPPORTED',
      confidence: 1,
    }));
    const input = assessment();
    const result = await verifier.verify(input, request);
    expect(result).toBe(input);
  });

  it('fails closed: a verifier outage fails the assessment instead of passing it unchecked', async () => {
    const systemOne = {
      enabled: true,
      settings: { model: 'm', requirementUnsupportedConfidence: 0.8 },
      ask: async () => {
        throw new AiClientError('AI_UNAVAILABLE', 'down', 503);
      },
    } as unknown as SystemOneClient;
    await expect(
      new RecommendationRequirementVerifier(systemOne).verify(
        assessment(),
        request,
      ),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
  });

  it('is inert and identity-free when System One is disabled', async () => {
    const { ask, verifier } = client(
      () => ({ choice: 'NOT_EVIDENCED', confidence: 1 }),
      false,
    );
    const input = assessment();
    expect(await verifier.verify(input, request)).toBe(input);
    expect(ask).not.toHaveBeenCalled();
    expect(verifier.identity).toBeNull();
  });

  it('keys the identity by verification version, model and threshold', () => {
    const { verifier } = client(() => ({ choice: 'SUPPORTED', confidence: 1 }));
    expect(verifier.identity).toBe(
      `${REQUIREMENT_VERIFICATION_VERSION}:jev-1.14.0:0.8`,
    );
  });
});
