import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, jest } from '@jest/globals';
import type { CvJobInsightsView } from '@hiresense/types';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import type { CvJobInsightsService } from './assessments/cv-job-insights.service';
import { CandidateJobFitController } from './candidate-job-fit.controller';
import { CandidateMatchingController } from './candidate-matching.controller';

const user = { id: 10n } as AuthenticatedUser;
const view: CvJobInsightsView = {
  id: 'Assess000001',
  jobVersionId: 'JobVersion001',
  resumeVersionId: 'ResumeVer0001',
  completedAt: '2026-11-18T00:00:00.000Z',
  status: 'SUCCEEDED',
  strengths: [],
  relatedStrengths: [],
  clarifications: [],
  coverage: 'COMPLETE',
  notices: ['REFERENCE_ONLY'],
  canRetry: false,
};

describe('CandidateMatchingController', () => {
  it('serves the safe insights view, never the scoring run', async () => {
    const insights = {
      getForCandidate: jest.fn(async () => view),
      requestForCandidate: jest.fn(async () => view),
    };
    const controller = new CandidateMatchingController(
      insights as unknown as CvJobInsightsService,
    );
    await expect(controller.getCurrent(user, 'Applicat0001')).resolves.toBe(
      view,
    );
    await expect(
      controller.requestAnalysis(user, 'Applicat0001'),
    ).resolves.toBe(view);
    expect(insights.getForCandidate).toHaveBeenCalledWith(10n, 'Applicat0001');
    expect(insights.requestForCandidate).toHaveBeenCalledWith(
      10n,
      'Applicat0001',
    );
    const serialized = JSON.stringify(view);
    for (const forbidden of [
      'score',
      'relevance',
      'weight',
      'confidence',
      'pipeline',
      'model',
      'diagnostics',
    ])
      expect(serialized.toLowerCase()).not.toContain(forbidden);
  });

  it('keeps the existing candidate routes', () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, CandidateMatchingController),
    ).toBe('candidates/me/applications/:applicationId/matching');
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        CandidateMatchingController.prototype.getCurrent,
      ),
    ).toBe('current');
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        CandidateMatchingController.prototype.requestAnalysis,
      ),
    ).toBe('requests');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        CandidateMatchingController.prototype.requestAnalysis,
      ),
    ).toBe(RequestMethod.POST);
  });
});

describe('CandidateJobFitController', () => {
  it('reads with GET and only creates through an explicit POST', async () => {
    const insights = {
      getPreview: jest.fn(async () => view),
      requestPreview: jest.fn(async () => view),
    };
    const controller = new CandidateJobFitController(
      insights as unknown as CvJobInsightsService,
    );
    expect(Reflect.getMetadata(PATH_METADATA, CandidateJobFitController)).toBe(
      'candidates/me/jobs/:jobId/fit',
    );
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        CandidateJobFitController.prototype.get,
      ),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        CandidateJobFitController.prototype.request,
      ),
    ).toBe(RequestMethod.POST);
    await controller.get(user, 'Job000000001', 'ResumeVer0001');
    expect(insights.getPreview).toHaveBeenCalledWith(
      10n,
      'Job000000001',
      'ResumeVer0001',
    );
    expect(insights.requestPreview).not.toHaveBeenCalled();
    await controller.request(user, 'Job000000001', {
      resumeVersionId: 'ResumeVer0001',
    });
    expect(insights.requestPreview).toHaveBeenCalledWith(
      10n,
      'Job000000001',
      'ResumeVer0001',
    );
  });
});
