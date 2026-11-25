import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import type { ResumeAnalysisState } from '@hiresense/types';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { AuditService } from '../audit/audit.service';
import type {
  CompanyAccessService,
  CompanyActor,
} from '../companies/company-access.service';
import type { ApplicationMatchingService } from '../matching/application-matching.service';
import type { ResumeParsingService } from '../resume-parsing/resume-parsing.service';
import { APPLICATION_MANAGE_MEMBERSHIP_ROLES } from './policies/application-access.policy';
import type { ApplicationsRepository } from './repositories/applications.repository';
import { RecruiterResumeAnalysisService } from './recruiter-resume-analysis.service';

const actor = { id: 9n } as CompanyActor;
const failed: ResumeAnalysisState = {
  status: 'FAILED',
  canRetry: true,
  profileAvailable: false,
  newerAnalysisAvailable: false,
  progress: null,
};
const pending: ResumeAnalysisState = {
  status: 'PENDING',
  canRetry: false,
  profileAvailable: false,
  newerAnalysisAvailable: false,
  progress: null,
};
const newerAvailable: ResumeAnalysisState = {
  status: 'SUCCEEDED',
  canRetry: false,
  profileAvailable: true,
  newerAnalysisAvailable: true,
  progress: null,
};
const adopted: ResumeAnalysisState = {
  ...newerAvailable,
  newerAnalysisAvailable: false,
};

function createService(options: { target?: object | null } = {}) {
  const requireCompanyAccess = jest.fn<
    () => Promise<{ company: { id: bigint } }>
  >(async () => ({ company: { id: 5n } }));
  const findRecruiterResumeTarget = jest.fn(async () =>
    options.target === undefined
      ? {
          id: 31n,
          jobVersionId: 41n,
          resumeVersionId: 21n,
          resumeParseRunId: 51n,
          publicId: 'application-1',
        }
      : options.target,
  );
  const getAnalysisState = jest.fn<
    (
      resumeVersionId: bigint,
      pinnedParseRunId?: bigint | null,
    ) => Promise<ResumeAnalysisState>
  >(async () => failed);
  const requestAnalysisForResumeVersion = jest.fn<
    (
      resumeVersionId: bigint,
      pinnedParseRunId?: bigint | null,
    ) => Promise<ResumeAnalysisState>
  >(async () => pending);
  const record = jest.fn(async () => ({}));
  const adoptLatestParseRun = jest.fn<
    ApplicationMatchingService['adoptLatestParseRun']
  >(async () => ({ publicId: 'MatchRun0002', resumeParseRunId: 52n }) as never);
  const applicationChanged = jest.fn(async () => undefined);
  const service = new RecruiterResumeAnalysisService(
    { requireCompanyAccess } as unknown as CompanyAccessService,
    { findRecruiterResumeTarget } as unknown as ApplicationsRepository,
    {
      getAnalysisState,
      requestAnalysisForResumeVersion,
    } as unknown as ResumeParsingService,
    { record } as unknown as AuditService,
    { adoptLatestParseRun } as unknown as ApplicationMatchingService,
    { applicationChanged } as unknown as DomainRealtimePublisher,
  );
  return {
    service,
    requireCompanyAccess,
    getAnalysisState,
    requestAnalysisForResumeVersion,
    adoptLatestParseRun,
    record,
    applicationChanged,
  };
}

describe('RecruiterResumeAnalysisService', () => {
  it('requires a write-capable company role to request an analysis', async () => {
    const f = createService();
    await f.service.request('company-1', 'application-1', actor);
    expect(f.requireCompanyAccess).toHaveBeenCalledWith(
      actor,
      'company-1',
      APPLICATION_MANAGE_MEMBERSHIP_ROLES,
    );
  });

  it('restarts a failed analysis of the submitted resume version and audits it', async () => {
    const f = createService();
    await expect(
      f.service.request('company-1', 'application-1', actor),
    ).resolves.toEqual(pending);
    expect(f.requestAnalysisForResumeVersion).toHaveBeenCalledWith(21n, 51n);
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RESUME_ANALYSIS_REQUESTED',
        entityId: 'application-1',
      }),
    );
  });

  it('reads the state against the application pin', async () => {
    const f = createService();
    await f.service.getState('company-1', 'application-1', actor);
    expect(f.getAnalysisState).toHaveBeenCalledWith(21n, 51n);
  });

  it('does not create another run while one is in flight or a profile exists', async () => {
    const f = createService();
    f.getAnalysisState.mockResolvedValueOnce(pending);
    await expect(
      f.service.request('company-1', 'application-1', actor),
    ).resolves.toEqual(pending);
    expect(f.requestAnalysisForResumeVersion).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  });

  it('hides applications of another company', async () => {
    const f = createService({ target: null });
    await expect(
      f.service.getState('company-1', 'application-9', actor),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      f.service.request('company-1', 'application-9', actor),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      f.service.adoptLatest('company-1', 'application-9', actor),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(f.requestAnalysisForResumeVersion).not.toHaveBeenCalled();
    expect(f.adoptLatestParseRun).not.toHaveBeenCalled();
  });

  describe('adoptLatest', () => {
    it('requires a write-capable company role and stops before any read or change when denied', async () => {
      const f = createService();
      f.requireCompanyAccess.mockRejectedValueOnce(new ForbiddenException());
      await expect(
        f.service.adoptLatest('company-1', 'application-1', actor),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(f.requireCompanyAccess).toHaveBeenCalledWith(
        actor,
        'company-1',
        APPLICATION_MANAGE_MEMBERSHIP_ROLES,
      );
      expect(f.adoptLatestParseRun).not.toHaveBeenCalled();
      expect(f.record).not.toHaveBeenCalled();
    });

    it('repins to the latest analysis, enqueues matching, audits and returns the new state', async () => {
      const f = createService();
      f.getAnalysisState
        .mockResolvedValueOnce(newerAvailable)
        .mockResolvedValueOnce(adopted);
      await expect(
        f.service.adoptLatest('company-1', 'application-1', actor),
      ).resolves.toEqual(adopted);
      expect(f.adoptLatestParseRun).toHaveBeenCalledWith({
        id: 31n,
        jobVersionId: 41n,
        resumeVersionId: 21n,
      });
      expect(f.getAnalysisState).toHaveBeenLastCalledWith(21n, 52n);
      expect(f.record).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: 9n,
          action: 'RESUME_ANALYSIS_ADOPTED',
          entityType: 'APPLICATION',
          entityId: 'application-1',
        }),
      );
      expect(f.applicationChanged).toHaveBeenCalledTimes(1);
      expect(f.applicationChanged).toHaveBeenCalledWith(
        'application-1',
        'activity',
      );
    });

    it('answers 409 and changes nothing when no newer analysis exists', async () => {
      const f = createService();
      f.getAnalysisState.mockResolvedValueOnce(adopted);
      await expect(
        f.service.adoptLatest('company-1', 'application-1', actor),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(f.adoptLatestParseRun).not.toHaveBeenCalled();
      expect(f.record).not.toHaveBeenCalled();
    });

    it('answers 409 without auditing when another adoption won the race', async () => {
      const f = createService();
      f.getAnalysisState.mockResolvedValueOnce(newerAvailable);
      f.adoptLatestParseRun.mockResolvedValueOnce(null);
      await expect(
        f.service.adoptLatest('company-1', 'application-1', actor),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(f.record).not.toHaveBeenCalled();
      expect(f.applicationChanged).not.toHaveBeenCalled();
    });
  });
});
