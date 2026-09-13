import { describe, expect, it, jest } from '@jest/globals';
import { CandidateMatchingController } from './candidate-matching.controller';
import { MatchingService } from './matching.service';

describe('CandidateMatchingController', () => {
  it('returns the mapped current result for the authenticated candidate', async () => {
    const getCurrentForCandidate = jest.fn(async () => ({
      id: 1n,
      publicId: 'MatchRun0001',
      applicationId: 2n,
      resumeParseRunId: 3n,
      jobVersionId: 4n,
      pipelineVersionId: 5n,
      application: { publicId: 'Applicat0001' },
      jobVersion: { publicId: 'Version000001' },
      status: 'SUCCEEDED',
      overallScore: { toString: () => '82.50' },
      startedAt: new Date('2026-08-27T00:00:00.000Z'),
      completedAt: new Date('2026-08-27T00:00:01.000Z'),
      errorCode: null,
      errorMessage: null,
      createdAt: new Date('2026-08-27T00:00:00.000Z'),
      pipelineVersion: {
        id: 5n,
        publicId: 'Pipeline0001',
        code: 'matching-hybrid-v2',
        pipelineType: 'MATCHING',
        semanticVersion: '2.0.0',
        codeRevision: null,
      },
      resumeParseRun: {
        id: 3n,
        publicId: 'ParseRun00001',
        pipelineVersionId: 6n,
        pipelineVersion: { publicId: 'Pipeline0002' },
        status: 'SUCCEEDED',
        detectedLanguage: 'en',
        startedAt: null,
        completedAt: null,
        createdAt: new Date('2026-08-27T00:00:00.000Z'),
      },
      components: [
        {
          id: 7n,
          matchRunId: 1n,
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
        id: 8n,
        publicId: 'Candidate001',
        email: 'candidate@example.com',
        roles: ['CANDIDATE'],
        sessionId: 9n,
        sessionPublicId: 'Session000001',
      },
      'Applicat0001',
    );

    expect(getCurrentForCandidate).toHaveBeenCalledWith('Applicat0001', 8n);
    expect(result).toEqual(
      expect.objectContaining({
        id: 'MatchRun0001',
        applicationId: 'Applicat0001',
        overallScore: 82.5,
        explainability: expect.objectContaining({ semanticModel: null }),
      }),
    );
    expect(result.components[0]?.details).toBeNull();
  });
});
