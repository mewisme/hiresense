import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import type { ApplicationCandidatesRepository } from '../../applications/repositories/application-candidates.repository';
import type { CompanyAccessService } from '../../companies/company-access.service';
import type { CompanyActor } from '../../companies/company-access.service';
import type {
  ApplicationAssessmentTarget,
  CvJobAssessmentRun,
  CvJobAssessmentRunsRepository,
} from './cv-job-assessment-runs.repository';
import type { CvJobAssessmentService } from './cv-job-assessment.service';
import { CvJobInsightsService } from './cv-job-insights.service';

const actor = { id: 9n, roles: ['RECRUITER'] } as unknown as CompanyActor;

function run(
  status: string,
  overrides: Record<string, unknown> = {},
): CvJobAssessmentRun {
  return {
    id: 100n,
    publicId: 'Assess000001',
    status,
    errorCode: null,
    completedAt:
      status === 'SUCCEEDED' ? new Date('2026-11-18T00:00:00Z') : null,
    jobVersion: { publicId: 'JobVersion001' },
    resumeVersion: { publicId: 'ResumeVer0001' },
    resumeParseRun: { publicId: 'Parse0000001' },
    ...overrides,
  } as unknown as CvJobAssessmentRun;
}

const target = {
  id: 50n,
  publicId: 'Applicat0001',
  candidateProfileId: 1n,
  jobVersionId: 5n,
  resumeVersionId: 3n,
  resumeParseRunId: 4n,
  currentAssessmentRunId: null,
  jobVersion: { publicId: 'JobVersion001' },
  resumeVersion: { publicId: 'ResumeVer0001', resumeId: 2n },
} as unknown as ApplicationAssessmentTarget;

const successAssessment = {
  role: { status: 'UNRELATED', citations: [] },
  responsibilities: { status: 'UNKNOWN', citations: [] },
  domain: { status: 'UNKNOWN', citations: [] },
  requirements: [
    {
      requirementId: 'q1',
      status: 'SUPPORTED',
      citations: [
        { source: 'RESUME', unitId: 'r1', quote: 'Built React dashboards' },
        { source: 'JOB', unitId: 'j1', quote: 'Experience with React' },
      ],
    },
  ],
  context: {
    omittedResumeUnits: 0,
    omittedJobUnits: 0,
    omittedRequirements: 0,
  },
  profile: { model: 'secret-model' },
};
const request = {
  requirements: [{ id: 'q1', text: 'React', priority: 'REQUIRED' }],
  resumeEvidence: [],
  jobEvidence: [],
  sourceCoverage: {
    totalResumeUnits: 0,
    totalJobUnits: 0,
    totalRequirements: 1,
  },
};

function setup(
  options: {
    latest?: CvJobAssessmentRun | null;
    current?: CvJobAssessmentRun | null;
    parseRunId?: bigint | null;
    previewTarget?: unknown;
    application?: ApplicationAssessmentTarget | null;
    manage?: boolean;
    input?: unknown;
    attachTo?: CvJobAssessmentRun;
  } = {},
) {
  let current = options.current ?? null;
  const runs = {
    findCandidateProfileId: jest.fn(async () => 1n),
    findPreviewTarget: jest.fn(async () =>
      options.previewTarget === undefined
        ? {
            jobVersionId: 5n,
            jobVersionPublicId: 'JobVersion001',
            resumeVersionId: 3n,
            resumeVersionPublicId: 'ResumeVer0001',
            resumeId: 2n,
          }
        : options.previewTarget,
    ),
    findLatestForPair: jest.fn(async () => options.latest ?? null),
    findCurrentForApplication: jest.fn(async () => current),
    attachToApplication: jest.fn(
      async (_id: bigint, value: CvJobAssessmentRun) => {
        current = value;
        return true;
      },
    ),
    findCandidateApplicationTarget: jest.fn(async () =>
      options.application === undefined ? target : options.application,
    ),
    findRecruiterApplicationTarget: jest.fn(async () =>
      options.application === undefined ? target : options.application,
    ),
  };
  const created = run('PENDING');
  const assessments = {
    ensureQueued: jest.fn(async () => undefined),
    canRetry: jest.fn(async () => false),
    requestRetry: jest.fn(async (value: CvJobAssessmentRun) => value),
    resolveInput: jest.fn(async () =>
      options.input === undefined ? { request: {} } : options.input,
    ),
    prepare: jest.fn(async () => options.attachTo ?? created),
    readValidated: jest.fn(() => ({ assessment: successAssessment })),
    storedSources: jest.fn(() => ({ request })),
  };
  const candidates = {
    findLatestSucceededParseRunId: jest.fn(async () =>
      options.parseRunId === undefined ? 4n : options.parseRunId,
    ),
  };
  const companyAccess = {
    requireCompanyAccess: jest.fn(
      async (_actor: unknown, _company: string, roles?: readonly string[]) => {
        const role = options.manage === false ? 'REVIEWER' : 'RECRUITER';
        if (roles && !roles.includes(role))
          throw new ForbiddenException('Insufficient company permission');
        return {
          company: { id: 7n },
          membership: { role },
          scope: 'COMPANY_MEMBER',
        };
      },
    ),
  };
  const service = new CvJobInsightsService(
    assessments as unknown as CvJobAssessmentService,
    runs as unknown as CvJobAssessmentRunsRepository,
    candidates as unknown as ApplicationCandidatesRepository,
    companyAccess as unknown as CompanyAccessService,
  );
  return { service, runs, assessments, candidates, companyAccess, created };
}

describe('CvJobInsightsService preview', () => {
  it('reading never creates, resets or enqueues anything', async () => {
    const { service, assessments } = setup();
    await expect(
      service.getPreview(10n, 'Job000000001', 'ResumeVer0001'),
    ).resolves.toMatchObject({ status: 'NOT_REQUESTED', strengths: [] });
    expect(assessments.resolveInput).not.toHaveBeenCalled();
    expect(assessments.prepare).not.toHaveBeenCalled();
    expect(assessments.ensureQueued).not.toHaveBeenCalled();
  });

  it('asks for a parsed CV instead of parsing again', async () => {
    const { service, assessments } = setup({ parseRunId: null });
    await expect(
      service.requestPreview(10n, 'Job000000001', 'ResumeVer0001'),
    ).resolves.toMatchObject({ status: 'WAITING_FOR_CV' });
    expect(assessments.prepare).not.toHaveBeenCalled();
  });

  it('hides jobs and CVs the candidate cannot use', async () => {
    const { service } = setup({ previewTarget: null });
    await expect(
      service.getPreview(10n, 'Job000000001', 'Foreign00001'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a run on explicit request and queues it durably', async () => {
    const { service, assessments, created } = setup();
    const view = await service.requestPreview(
      10n,
      'Job000000001',
      'ResumeVer0001',
    );
    expect(assessments.resolveInput).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateProfileId: 1n,
        resumeParseRunId: 4n,
        jobVersionId: 5n,
        resumeId: 2n,
      }),
      { initializeProfile: true },
    );
    expect(assessments.ensureQueued).toHaveBeenCalledWith(created);
    expect(view).toMatchObject({ status: 'PENDING', id: 'Assess000001' });
  });

  it('reuses an existing success even when the configured model changed since', async () => {
    const existing = run('SUCCEEDED');
    const { service, assessments } = setup({ latest: existing });
    const view = await service.requestPreview(
      10n,
      'Job000000001',
      'ResumeVer0001',
    );
    expect(assessments.resolveInput).not.toHaveBeenCalled();
    expect(assessments.prepare).not.toHaveBeenCalled();
    expect(view.status).toBe('SUCCEEDED');
    expect(view.strengths).toHaveLength(1);
  });

  it('reports unavailable without a run when no concrete model profile is ready', async () => {
    const { service, assessments } = setup({ input: null });
    await expect(
      service.requestPreview(10n, 'Job000000001', 'ResumeVer0001'),
    ).resolves.toMatchObject({ status: 'UNAVAILABLE', id: null });
    expect(assessments.prepare).not.toHaveBeenCalled();
  });

  it('serializes strengths with quotes only, never score or model identity', async () => {
    const { service } = setup({ latest: run('SUCCEEDED') });
    const view = await service.getPreview(10n, 'Job000000001', 'ResumeVer0001');
    const json = JSON.stringify(view);
    expect(json).toContain('Built React dashboards');
    for (const leaked of [
      'secret-model',
      'unitId',
      'relevance',
      'score',
      'profile',
    ])
      expect(json).not.toContain(leaked);
  });

  it('fails closed when a stored success no longer validates', async () => {
    const { service, assessments } = setup({ latest: run('SUCCEEDED') });
    assessments.readValidated.mockImplementation(() => {
      throw new Error('quote mismatch');
    });
    const view = await service.getPreview(10n, 'Job000000001', 'ResumeVer0001');
    expect(view).toMatchObject({
      status: 'FAILED',
      canRetry: false,
      strengths: [],
      clarifications: [],
    });
  });

  it('offers retry only when the gateway says the failure is retryable', async () => {
    const failed = run('FAILED', { errorCode: 'LLM_TIMEOUT' });
    const { service, assessments } = setup({ latest: failed });
    assessments.canRetry.mockResolvedValue(true);
    await expect(
      service.getPreview(10n, 'Job000000001', 'ResumeVer0001'),
    ).resolves.toMatchObject({ status: 'FAILED', canRetry: true });
    // GET never re-queues even for a retryable failure.
    expect(assessments.requestRetry).not.toHaveBeenCalled();
  });
});

describe('CvJobInsightsService application views', () => {
  it('does not leak another candidate application', async () => {
    const { service } = setup({ application: null });
    await expect(
      service.getForCandidate(10n, 'Other0000001'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads the pinned pointer only and waits for a CV when there is no pin', async () => {
    const pinned = setup();
    await expect(
      pinned.service.getForCandidate(10n, 'Applicat0001'),
    ).resolves.toMatchObject({ status: 'NOT_REQUESTED' });
    expect(pinned.runs.findLatestForPair).not.toHaveBeenCalled();
    const unpinned = setup({
      application: {
        ...target,
        resumeParseRunId: null,
      } as ApplicationAssessmentTarget,
    });
    await expect(
      unpinned.service.getForCandidate(10n, 'Applicat0001'),
    ).resolves.toMatchObject({ status: 'WAITING_FOR_CV' });
  });

  it('requests from the application pin and attaches only the exact tuple', async () => {
    const { service, runs, assessments, created } = setup();
    const view = await service.requestForCandidate(10n, 'Applicat0001');
    expect(assessments.resolveInput).toHaveBeenCalledWith(
      expect.objectContaining({
        resumeParseRunId: 4n,
        resumeVersionId: 3n,
        jobVersionId: 5n,
      }),
      { initializeProfile: true },
    );
    expect(runs.attachToApplication).toHaveBeenCalledWith(50n, created);
    expect(view.status).toBe('PENDING');
  });

  it('keeps an attached success untouched on repeated requests', async () => {
    const success = run('SUCCEEDED');
    const { service, runs, assessments } = setup({ current: success });
    const view = await service.requestForCandidate(10n, 'Applicat0001');
    expect(view.status).toBe('SUCCEEDED');
    expect(assessments.prepare).not.toHaveBeenCalled();
    expect(runs.attachToApplication).not.toHaveBeenCalled();
  });
});

describe('CvJobInsightsService recruiter', () => {
  it('a reviewer can read, gets canRequest=false and cannot create a run', async () => {
    const { service, assessments } = setup({ manage: false });
    await expect(
      service.getForRecruiter('Company00001', 'Applicat0001', actor),
    ).resolves.toMatchObject({ status: 'NOT_REQUESTED', canRequest: false });
    await expect(
      service.requestForRecruiter('Company00001', 'Applicat0001', actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(assessments.prepare).not.toHaveBeenCalled();
    expect(assessments.resolveInput).not.toHaveBeenCalled();
  });

  it('a manager can request and sees the full judged requirement list', async () => {
    const { service } = setup({ current: run('SUCCEEDED') });
    const view = await service.getForRecruiter(
      'Company00001',
      'Applicat0001',
      actor,
    );
    expect(view.canRequest).toBe(true);
    expect(view.requirements).toEqual([
      expect.objectContaining({ text: 'React', status: 'SUPPORTED' }),
    ]);
  });

  it('does not expose another company application', async () => {
    const { service } = setup({ application: null });
    await expect(
      service.getForRecruiter('Company00001', 'Applicat0001', actor),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps a neutral view when no CV analysis exists yet', async () => {
    const { service } = setup({
      application: {
        ...target,
        resumeParseRunId: null,
      } as ApplicationAssessmentTarget,
    });
    await expect(
      service.getForRecruiter('Company00001', 'Applicat0001', actor),
    ).resolves.toMatchObject({ status: 'WAITING_FOR_CV', canRequest: true });
  });
});
