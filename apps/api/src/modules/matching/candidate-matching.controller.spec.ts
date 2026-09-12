import { describe, expect, it, jest } from '@jest/globals';
import { CandidateMatchingController } from './candidate-matching.controller';
import { MatchingService } from './matching.service';

describe('CandidateMatchingController', () => {
  it('returns the mapped current result for the authenticated candidate', async () => {
    const getCurrentForCandidate = jest.fn(async () => ({
      id: 'run',
      applicationId: 'application',
      resumeParseRunId: 'parse-run',
      jobVersionId: 'job-version',
      pipelineVersionId: 'pipeline',
      status: 'SUCCEEDED',
      overallScore: { toString: () => '82.50' },
      startedAt: new Date('2026-08-27T00:00:00.000Z'),
      completedAt: new Date('2026-08-27T00:00:01.000Z'),
      errorCode: null,
      errorMessage: null,
      createdAt: new Date('2026-08-27T00:00:00.000Z'),
      pipelineVersion: {
        id: 'pipeline',
        code: 'matching-hybrid-v2',
        pipelineType: 'MATCHING',
        semanticVersion: '2.0.0',
        codeRevision: null,
      },
      resumeParseRun: {
        id: 'parse-run',
        pipelineVersionId: 'parse-pipeline',
        status: 'SUCCEEDED',
        detectedLanguage: 'en',
        startedAt: null,
        completedAt: null,
        createdAt: new Date('2026-08-27T00:00:00.000Z'),
      },
      components: [
        {
          id: 'component',
          matchRunId: 'run',
          componentCode: 'SKILL_SEMANTIC',
          rawScore: { toString: () => '72' },
          weight: { toString: () => '0.15' },
          weightedScore: { toString: () => '10.8' },
          details: {
            status: 'SCORED',
            sourceIdentity: {
              semanticProfile: {
                provider: 'sentence-transformers',
                model: 'BAAI/bge-m3',
                revision: 'secret-revision',
                outputDimension: 1024,
                configHash: 'a'.repeat(64),
              },
            },
          },
          createdAt: new Date('2026-08-27T00:00:01.000Z'),
        },
      ],
      skillResults: [],
    }));
    const controller = new CandidateMatchingController({
      getCurrentForCandidate,
    } as unknown as MatchingService);

    const result = await controller.getCurrent(
      {
        id: 'candidate',
        email: 'candidate@example.com',
        roles: ['CANDIDATE'],
        sessionId: 'session',
      },
      'application',
    );

    expect(getCurrentForCandidate).toHaveBeenCalledWith(
      'application',
      'candidate',
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'run',
        applicationId: 'application',
        overallScore: 82.5,
        explainability: expect.objectContaining({ semanticModel: null }),
      }),
    );
    expect(result.components[0]?.details).toBeNull();
  });
});
