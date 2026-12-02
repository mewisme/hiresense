import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { Readable } from 'node:stream';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CompanyAccessService,
  type CompanyActor,
} from '../companies/company-access.service';
import { CompaniesRepository } from '../companies/repositories/companies.repository';
import { ApplicationMatchingService } from '../matching/application-matching.service';
import { MatchingService } from '../matching/matching.service';
import { MatchingController } from '../matching/matching.controller';
import type { ApplicationMatchRunsRepository } from '../matching/repositories/application-match-runs.repository';
import { FileStorageService } from '../files/file-storage.service';
import { AuditService } from '../audit/audit.service';
import type { ResumeParseProfilesRepository } from '../resume-profiles/repositories/resume-parse-profiles.repository';
import type { ResumeProfileReaderService } from '../resume-profiles/resume-profile-reader.service';
import type { InterviewsRepository } from '../interviews/interviews.repository';
import type { NotificationPublisher } from '../notifications/notification.publisher';
import { ApplicationsService } from './applications.service';
import { ApplicationCandidatesRepository } from './repositories/application-candidates.repository';
import { ApplicationJobsRepository } from './repositories/application-jobs.repository';
import { ApplicationStageHistoryRepository } from './repositories/application-stage-history.repository';
import { ApplicationsRepository } from './repositories/applications.repository';
import { RecruitmentStagesRepository } from './repositories/recruitment-stages.repository';
import type { SystemRecruitmentStageCode } from './types/recruitment-stage.type';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';
import { CandidateApplicationsQueryDto } from './dto/application-list-query.dto';

const recruiterQuery = (
  overrides: Partial<RecruiterApplicationsQueryDto> = {},
) => Object.assign(new RecruiterApplicationsQueryDto(), overrides);
const candidateQuery = (
  overrides: Partial<CandidateApplicationsQueryDto> = {},
) => Object.assign(new CandidateApplicationsQueryDto(), overrides);

const NOW = new Date('2026-08-18T00:00:00.000Z');
const CANDIDATE_USER_ID = 1n;
const RECRUITER_USER_ID = 2n;
const REVIEWER_USER_ID = 3n;
const RECRUITER_ACTOR: CompanyActor = {
  id: RECRUITER_USER_ID,
  roles: ['RECRUITER'],
};
const REVIEWER_ACTOR: CompanyActor = {
  id: REVIEWER_USER_ID,
  roles: ['RECRUITER'],
};
const ADMIN_ACTOR: CompanyActor = { id: 4n, roles: ['ADMIN'] };
const COMPANY_INTERNAL_ID = 10n;
const JOB_INTERNAL_ID = 20n;
const JOB_VERSION_INTERNAL_ID = 21n;
const CANDIDATE_PROFILE_INTERNAL_ID = 30n;
const RESUME_VERSION_INTERNAL_ID = 40n;
const APPLICATION_INTERNAL_ID = 50n;
const FILE_OBJECT_INTERNAL_ID = 60n;
const PARSE_RUN_INTERNAL_ID = 90n;

interface MockStage {
  id: bigint;
  publicId: string;
  companyId: bigint | null;
  code: string;
  name: string;
  ordinal: number;
  isTerminal: boolean;
  terminalOutcome: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface MockApplication {
  id: bigint;
  publicId: string;
  jobId: bigint;
  jobVersionId: bigint;
  candidateProfileId: bigint;
  resumeVersionId: bigint;
  currentStageId: bigint;
  currentMatchRunId: bigint | null;
  source: string;
  coverLetter: string | null;
  appliedAt: Date;
  withdrawnAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockApplicationWithStage extends MockApplication {
  currentStage: MockStage;
  job: { companyId: bigint };
}

function stage(
  code: SystemRecruitmentStageCode,
  overrides: Partial<MockStage> = {},
): MockStage {
  const terminal =
    code === 'HIRED' || code === 'REJECTED' || code === 'WITHDRAWN';
  const stageId = BigInt(
    [
      'APPLIED',
      'SCREENING',
      'INTERVIEW',
      'OFFER',
      'HIRED',
      'REJECTED',
      'WITHDRAWN',
    ].indexOf(code) + 1,
  );
  return {
    id: stageId,
    publicId: `stage-${code.toLowerCase()}`,
    companyId: null,
    code,
    name: code,
    ordinal: 1,
    isTerminal: terminal,
    terminalOutcome: terminal ? code : null,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function application(
  overrides: Partial<MockApplication> = {},
): MockApplication {
  return {
    id: APPLICATION_INTERNAL_ID,
    publicId: 'application-1',
    jobId: JOB_INTERNAL_ID,
    jobVersionId: JOB_VERSION_INTERNAL_ID,
    candidateProfileId: CANDIDATE_PROFILE_INTERNAL_ID,
    resumeVersionId: RESUME_VERSION_INTERNAL_ID,
    currentStageId: stage('APPLIED').id,
    currentMatchRunId: null,
    source: 'DIRECT',
    coverLetter: null,
    appliedAt: NOW,
    withdrawnAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function applicationWithStage(
  code: SystemRecruitmentStageCode,
  overrides: Partial<MockApplication> = {},
): MockApplicationWithStage {
  const currentStage = stage(code);
  return {
    ...application({ currentStageId: currentStage.id, ...overrides }),
    currentStage,
    job: { companyId: COMPANY_INTERNAL_ID },
  };
}

function storedProfile() {
  const span = { text: 'x', start: 0, end: 1, page: 1 };
  return {
    schemaVersion: 'profile-1',
    detectedLanguage: 'en',
    personal: {
      fullName: { value: 'Nguyen Van A', evidence: span },
      headline: null,
      emails: [],
      phones: [],
      address: null,
      links: [],
    },
    sensitive: {
      dateOfBirth: { value: '01/01/1990', evidence: span },
      gender: null,
      maritalStatus: null,
      nationality: null,
    },
    summary: null,
    experiences: [],
    educations: [],
    projects: [],
    certifications: [],
    languages: [],
    skills: { listed: [], recognized: [] },
    additional: [
      { code: 'awards', heading: null, items: [] },
      {
        code: 'references',
        heading: null,
        items: [{ text: 'Ref', rawDateRange: null, evidence: span }],
      },
    ],
    sections: [],
    derived: {
      referenceDate: '2026-08-01',
      totalExperienceMonthsSummed: 0,
      totalExperienceMonthsUnique: 0,
      hasOverlappingExperiences: false,
      careerGaps: [],
      highestDegreeLevel: null,
      earliestExperienceStart: null,
      latestExperienceEnd: null,
    },
    quality: {
      extractionPath: 'llm',
      warnings: [],
      dropped: {
        experiences: 0,
        educations: 0,
        projects: 0,
        certifications: 0,
      },
    },
  };
}

function createMocks() {
  const tx = { id: 'tx' };
  const transaction =
    jest.fn<
      (callback: (client: unknown) => Promise<unknown>) => Promise<unknown>
    >();
  transaction.mockImplementation(async (callback) => callback(tx));

  const findProfileByUserId = jest.fn(async () => ({
    id: CANDIDATE_PROFILE_INTERNAL_ID,
  }));
  const lockOwnedResumeVersion = jest.fn(
    async () => RESUME_VERSION_INTERNAL_ID as bigint | null,
  );
  const findForAccess = jest.fn(async () => ({
    id: COMPANY_INTERNAL_ID,
    status: 'ACTIVE',
    memberships: [{ role: 'RECRUITER', status: 'ACTIVE' }],
  }));

  const lockPublishedByPublicId = jest.fn();
  const findCompanyJobByPublicId = jest.fn();
  lockPublishedByPublicId.mockImplementation(async () => ({
    id: JOB_INTERNAL_ID,
    currentPublishedVersionId: JOB_VERSION_INTERNAL_ID,
  }));
  findCompanyJobByPublicId.mockImplementation(async () => ({
    id: JOB_INTERNAL_ID,
    publicId: 'job-1',
    versions: [
      {
        id: JOB_VERSION_INTERNAL_ID,
        publicId: 'job-version-1',
        versionNo: 1,
        versionStatus: 'PUBLISHED',
        title: 'Backend Engineer',
        publishedAt: NOW,
      },
    ],
  }));

  const findByJobAndCandidate = jest.fn();
  const createApplication = jest.fn();
  const attachLatestAssessmentRun = jest.fn(async () => undefined);
  const findSelectedJob = jest.fn(async () => ({
    company: { publicId: 'company-1' },
  }));
  const findSelectedApplication = jest.fn(async () => ({
    id: APPLICATION_INTERNAL_ID,
    job: { company: { publicId: 'company-1' } },
  }));
  const summarizeApplications = jest.fn(async () => ({
    all: 41,
    unseen: 20,
    applied: 25,
    inProgress: 15,
    stale: 10,
  }));
  const markViewed = jest.fn(async () => ({
    firstViewedAt: NOW,
    lastViewedAt: NOW,
  }));
  const findCandidateOwnedByPublicIdWithDetail = jest.fn();
  const lockCandidateOwnedByPublicId = jest.fn();
  const findCandidateOwnedByPublicIdWithStage = jest.fn();
  const withdrawApplication = jest.fn();
  const findRecruiterApplications = jest.fn();
  const countRecruiterApplications = jest.fn();
  const findRecruiterOwnedByPublicIdWithDetail = jest.fn();
  const lockRecruiterOwnedByPublicId = jest.fn();
  const findRecruiterOwnedByPublicIdWithStage = jest.fn();
  const updateCurrentStage = jest.fn();
  const findRecruiterResumeTarget = jest.fn();

  findByJobAndCandidate.mockImplementation(async () => null);
  createApplication.mockImplementation(async () => application());
  findCandidateOwnedByPublicIdWithDetail.mockImplementation(async () =>
    application(),
  );
  lockCandidateOwnedByPublicId.mockImplementation(async () => true);
  findCandidateOwnedByPublicIdWithStage.mockImplementation(async () =>
    applicationWithStage('APPLIED'),
  );
  withdrawApplication.mockImplementation(
    async (_id, currentStageId, withdrawnAt) =>
      application({ currentStageId, withdrawnAt }),
  );
  findRecruiterApplications.mockImplementation(async () => []);
  countRecruiterApplications.mockImplementation(async () => 0);
  findRecruiterOwnedByPublicIdWithDetail.mockImplementation(async () =>
    application(),
  );
  lockRecruiterOwnedByPublicId.mockImplementation(async () => true);
  findRecruiterOwnedByPublicIdWithStage.mockImplementation(async () =>
    applicationWithStage('APPLIED'),
  );
  updateCurrentStage.mockImplementation(async (_id, currentStageId) =>
    application({ currentStageId }),
  );
  findRecruiterResumeTarget.mockImplementation(async () => ({
    id: APPLICATION_INTERNAL_ID,
    publicId: 'application-1',
    resumeVersionId: RESUME_VERSION_INTERNAL_ID,
    resumeVersion: {
      id: RESUME_VERSION_INTERNAL_ID,
      publicId: 'resume-version-1',
      versionNo: 1,
      fileObjectId: FILE_OBJECT_INTERNAL_ID,
      resume: { id: 41n, publicId: 'resume-1', name: 'Backend CV' },
    },
  }));

  const APPLIED_AT = new Date('2026-08-10T00:00:00.000Z');
  const findRecruiterProfileTarget = jest.fn<
    () => Promise<{
      id: bigint;
      publicId: string;
      appliedAt: Date;
      resumeParseRunId: bigint | null;
      resumeVersionId: bigint;
      resumeVersion: { publicId: string };
    } | null>
  >(async () => ({
    id: APPLICATION_INTERNAL_ID,
    publicId: 'application-1',
    appliedAt: APPLIED_AT,
    resumeParseRunId: PARSE_RUN_INTERNAL_ID,
    resumeVersionId: RESUME_VERSION_INTERNAL_ID,
    resumeVersion: { publicId: 'resume-version-1' },
  }));
  const findLatestSucceededParseRunId = jest.fn(
    async () => PARSE_RUN_INTERNAL_ID as bigint | null,
  );
  const recordAudit = jest.fn(async () => ({}));
  const findProfilePointerByParseRunId = jest.fn(
    async () =>
      ({
        id: 80n,
        profileFileObjectId: 81n,
        sha256: 'a'.repeat(64),
      }) as { id: bigint; profileFileObjectId: bigint; sha256: string } | null,
  );
  const findLatestProfilePointerByVersion = jest.fn<
    (resumeVersionId: bigint) => Promise<{
      id: bigint;
      profileFileObjectId: bigint;
      sha256: string;
    } | null>
  >(async () => null);
  const readResumeProfile = jest.fn<(...args: unknown[]) => Promise<unknown>>(
    async () => ({ profile: storedProfile(), corrected: false }),
  );

  const findActiveSystemByCode = jest.fn();
  const findActiveSystemByPublicId = jest.fn();
  const findActiveSystem = jest.fn();
  const findActiveForCompanyByPublicId = jest.fn();
  findActiveSystemByCode.mockImplementation(async (code) => stage(code));
  findActiveSystemByPublicId.mockImplementation(async () => stage('SCREENING'));
  findActiveSystem.mockImplementation(async () => [
    stage('APPLIED', { ordinal: 10 }),
    stage('SCREENING', { ordinal: 20 }),
  ]);
  findActiveForCompanyByPublicId.mockImplementation(async () =>
    stage('SCREENING'),
  );

  const createHistory = jest.fn();
  const findCandidateHistory = jest.fn();
  const findRecruiterHistory = jest.fn();
  createHistory.mockImplementation(async () => ({ id: 70n }));
  findCandidateHistory.mockImplementation(async () => []);
  findRecruiterHistory.mockImplementation(async () => []);

  const openFile = jest.fn();
  openFile.mockImplementation(async () => ({
    fileObject: { id: FILE_OBJECT_INTERNAL_ID, originalFilename: 'cv-v1.pdf' },
    stream: Readable.from([Buffer.from('%PDF-test')]),
    contentType: 'application/pdf',
    sizeBytes: 9n,
    sha256: 'sha256',
  }));

  const prisma = {
    $transaction: transaction,
    job: { findFirst: findSelectedJob },
    application: { findFirst: findSelectedApplication },
  } as unknown as PrismaService;
  const fileStorageService = {
    open: openFile,
  } as unknown as FileStorageService;
  const applicationCandidatesRepository = {
    findProfileByUserId,
    lockOwnedResumeVersion,
    findLatestSucceededParseRunId,
  } as unknown as ApplicationCandidatesRepository;
  const companyAccessService = new CompanyAccessService({
    findForAccess,
  } as unknown as CompaniesRepository);
  const requireCompanyAccess = jest.spyOn(
    companyAccessService,
    'requireCompanyAccess',
  );
  const applicationJobsRepository = {
    lockPublishedByPublicId,
    findCompanyJobByPublicId,
  } as unknown as ApplicationJobsRepository;
  const applicationsRepository = {
    findByJobAndCandidate,
    create: createApplication,
    attachLatestAssessmentRun,
    summarizeApplications,
    markViewed,
    findCandidateOwnedByPublicIdWithDetail,
    lockCandidateOwnedByPublicId,
    findCandidateOwnedByPublicIdWithStage,
    withdraw: withdrawApplication,
    findRecruiterApplications,
    countRecruiterApplications,
    findRecruiterOwnedByPublicIdWithDetail,
    lockRecruiterOwnedByPublicId,
    findRecruiterOwnedByPublicIdWithStage,
    updateCurrentStage,
    findRecruiterResumeTarget,
    findRecruiterProfileTarget,
  } as unknown as ApplicationsRepository;
  const recruitmentStagesRepository = {
    findActiveSystemByCode,
    findActiveSystemByPublicId,
    findActiveSystem,
    findActiveForCompanyByPublicId,
  } as unknown as RecruitmentStagesRepository;
  const applicationStageHistoryRepository = {
    create: createHistory,
    findCandidateVisibleByApplicationId: findCandidateHistory,
    findByApplicationId: findRecruiterHistory,
  } as unknown as ApplicationStageHistoryRepository;

  const enqueue = jest.fn(async () => null);
  const realtime = {
    applicationChanged: jest.fn(async () => undefined),
    publish: jest.fn(async () => undefined),
  };
  const applicationMatchingService = {
    enqueue,
  } as unknown as ApplicationMatchingService;
  const cancelFutureScheduledForApplication = jest.fn<
    (...args: unknown[]) => Promise<
      Array<{
        interviewId: bigint;
        scheduleRevision: number;
        eventPublicId: string;
      }>
    >
  >(async () => []);
  const recordNotification = jest.fn(async (..._args: unknown[]) => ({}));

  const service = new ApplicationsService(
    prisma,
    fileStorageService,
    companyAccessService,
    applicationsRepository,
    recruitmentStagesRepository,
    applicationStageHistoryRepository,
    applicationCandidatesRepository,
    applicationJobsRepository,
    { record: recordAudit } as unknown as AuditService,
    {
      findByParseRunId: findProfilePointerByParseRunId,
      findLatestByResumeVersionId: findLatestProfilePointerByVersion,
    } as unknown as ResumeParseProfilesRepository,
    { read: readResumeProfile } as unknown as ResumeProfileReaderService,
    realtime as unknown as DomainRealtimePublisher,
    {
      cancelFutureScheduledForApplication,
    } as unknown as InterviewsRepository,
    applicationMatchingService,
    { recordEvent: recordNotification } as unknown as NotificationPublisher,
  );

  return {
    tx,
    service,
    mocks: {
      transaction,
      findProfileByUserId,
      lockOwnedResumeVersion,
      requireCompanyAccess,
      findForAccess,
      lockPublishedByPublicId,
      findCompanyJobByPublicId,
      findByJobAndCandidate,
      attachLatestAssessmentRun,
      createApplication,
      summarizeApplications,
      markViewed,
      findSelectedJob,
      findSelectedApplication,
      findCandidateOwnedByPublicIdWithDetail,
      lockCandidateOwnedByPublicId,
      findCandidateOwnedByPublicIdWithStage,
      withdrawApplication,
      findRecruiterApplications,
      countRecruiterApplications,
      findRecruiterOwnedByPublicIdWithDetail,
      lockRecruiterOwnedByPublicId,
      findRecruiterOwnedByPublicIdWithStage,
      updateCurrentStage,
      findRecruiterResumeTarget,
      findRecruiterProfileTarget,
      findLatestSucceededParseRunId,
      recordAudit,
      findProfilePointerByParseRunId,
      findLatestProfilePointerByVersion,
      readResumeProfile,
      findActiveSystemByCode,
      findActiveSystemByPublicId,
      findActiveSystem,
      findActiveForCompanyByPublicId,
      createHistory,
      findCandidateHistory,
      findRecruiterHistory,
      openFile,
      enqueue,
      realtime,
      cancelFutureScheduledForApplication,
      recordNotification,
    },
  };
}

describe('ApplicationsService - candidate apply', () => {
  it('snapshots exact published JobVersion and selected ResumeVersion', async () => {
    const { tx, service, mocks } = createMocks();
    const result = await service.apply('job-1', CANDIDATE_USER_ID, {
      resumeVersionId: 'resume-version-1',
      coverLetter: 'Hello',
    });

    expect(mocks.lockPublishedByPublicId).toHaveBeenCalledWith('job-1', tx);
    expect(mocks.lockOwnedResumeVersion).toHaveBeenCalledWith(
      CANDIDATE_PROFILE_INTERNAL_ID,
      'resume-version-1',
      tx,
    );
    expect(mocks.createApplication).toHaveBeenCalledWith(
      {
        jobId: JOB_INTERNAL_ID,
        jobVersionId: JOB_VERSION_INTERNAL_ID,
        candidateProfileId: CANDIDATE_PROFILE_INTERNAL_ID,
        resumeVersionId: RESUME_VERSION_INTERNAL_ID,
        resumeParseRunId: PARSE_RUN_INTERNAL_ID,
        currentStageId: stage('APPLIED').id,
        source: 'DIRECT',
        coverLetter: 'Hello',
      },
      tx,
    );
    expect(mocks.createHistory).toHaveBeenCalledWith(
      {
        applicationId: APPLICATION_INTERNAL_ID,
        fromStageId: null,
        toStageId: stage('APPLIED').id,
        changedByUserId: CANDIDATE_USER_ID,
        note: null,
      },
      tx,
    );
    expect(result.application.jobVersionId).toBe(JOB_VERSION_INTERNAL_ID);
    expect(mocks.realtime.applicationChanged.mock.calls).toEqual([
      ['application-1', 'applications'],
      ['application-1', 'activity'],
    ]);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      {
        id: APPLICATION_INTERNAL_ID,
        jobVersionId: JOB_VERSION_INTERNAL_ID,
        resumeVersionId: RESUME_VERSION_INTERNAL_ID,
      },
      'hybrid',
    );
  });

  it('attaches the newest pair assessment of the exact pin inside the apply transaction', async () => {
    const { tx, service, mocks } = createMocks();
    await service.apply('job-1', CANDIDATE_USER_ID, {
      resumeVersionId: 'resume-version-1',
    });
    expect(mocks.attachLatestAssessmentRun).toHaveBeenCalledTimes(1);
    const [application, db] = mocks.attachLatestAssessmentRun.mock
      .calls[0] as unknown as [Record<string, unknown>, unknown];
    expect(db).toBe(tx);
    expect(application).toMatchObject({
      id: APPLICATION_INTERNAL_ID,
      jobVersionId: JOB_VERSION_INTERNAL_ID,
    });
    // Never waits for an assessment: it is a single pointer update.
    expect(mocks.createApplication.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.attachLatestAssessmentRun.mock.invocationCallOrder[0] as number,
    );
  });

  it('rejects apply when CandidateProfile does not exist', async () => {
    const { service, mocks } = createMocks();
    mocks.findProfileByUserId.mockImplementation(async () => null);

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.lockPublishedByPublicId).not.toHaveBeenCalled();
  });

  it('rejects apply when Job is unavailable', async () => {
    const { service, mocks } = createMocks();
    mocks.lockPublishedByPublicId.mockImplementation(async () => null);

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.lockOwnedResumeVersion).not.toHaveBeenCalled();
  });

  it('rejects ResumeVersion not owned by Candidate', async () => {
    const { service, mocks } = createMocks();
    mocks.lockOwnedResumeVersion.mockImplementation(async () => false);

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-x',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it('rejects duplicate application before create', async () => {
    const { service, mocks } = createMocks();
    mocks.findByJobAndCandidate.mockImplementation(async () => application());

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it('hints only after the apply transaction commits and never on rollback', async () => {
    const held = createMocks();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    held.mocks.transaction.mockImplementation(async (callback) => {
      const value = await callback(held.tx);
      await gate;
      return value;
    });
    const applying = held.service.apply('job-1', CANDIDATE_USER_ID, {
      resumeVersionId: 'resume-version-1',
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(held.mocks.createApplication).toHaveBeenCalled();
    expect(held.mocks.realtime.applicationChanged).not.toHaveBeenCalled();
    release();
    await applying;
    expect(held.mocks.realtime.applicationChanged).toHaveBeenCalledTimes(2);

    const rolledBack = createMocks();
    rolledBack.mocks.transaction.mockImplementation(async (callback) => {
      await callback(rolledBack.tx);
      throw new Error('commit failed');
    });
    await expect(
      rolledBack.service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toThrow('commit failed');
    expect(rolledBack.mocks.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('maps concurrent P2002 duplicate protection to ConflictException', async () => {
    const { service, mocks } = createMocks();
    mocks.createApplication.mockImplementation(async () => {
      throw { code: 'P2002' };
    });

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('fails when system APPLIED stage is not configured', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByCode.mockImplementation(async () => null);

    await expect(
      service.apply('job-1', CANDIDATE_USER_ID, {
        resumeVersionId: 'resume-version-1',
      }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe('ApplicationsService - candidate applications', () => {
  it('lists only applications of current CandidateProfile', async () => {
    const { service, mocks } = createMocks();
    const result = await service.listMine(CANDIDATE_USER_ID, candidateQuery());
    expect(mocks.findRecruiterApplications).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateProfileId: CANDIDATE_PROFILE_INTERNAL_ID,
        actor: { id: CANDIDATE_USER_ID, roles: [] },
        take: 20,
        skip: 0,
        sortBy: 'APPLIED_AT',
      }),
    );
    expect(result.summary).toEqual({
      all: 41,
      unseen: null,
      applied: 25,
      inProgress: 15,
      stale: 10,
    });
    expect(result.pagination.total).toBe(0);
  });

  it('returns 404 when candidate accesses application outside ownership scope', async () => {
    const { service, mocks } = createMocks();
    mocks.findCandidateOwnedByPublicIdWithDetail.mockImplementation(
      async () => null,
    );

    await expect(
      service.getMine('application-other', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.findCandidateHistory).not.toHaveBeenCalled();
  });

  it('returns candidate-visible history for owned application', async () => {
    const { service, mocks } = createMocks();
    mocks.findCandidateHistory.mockImplementation(async () => [
      { id: 'history-1' },
    ]);

    const result = await service.getMine('application-1', CANDIDATE_USER_ID);

    expect(mocks.findCandidateHistory).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
    );
    expect(result.history).toEqual([{ id: 'history-1' }]);
  });
});

describe('ApplicationsService - withdraw', () => {
  it('withdraws atomically and appends history', async () => {
    const { tx, service, mocks } = createMocks();
    const result = await service.withdraw('application-1', CANDIDATE_USER_ID);

    expect(mocks.lockCandidateOwnedByPublicId).toHaveBeenCalledWith(
      'application-1',
      CANDIDATE_PROFILE_INTERNAL_ID,
      tx,
    );
    expect(mocks.withdrawApplication).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      stage('WITHDRAWN').id,
      expect.any(Date),
      tx,
    );
    expect(mocks.createHistory).toHaveBeenCalledWith(
      {
        applicationId: APPLICATION_INTERNAL_ID,
        fromStageId: stage('APPLIED').id,
        toStageId: stage('WITHDRAWN').id,
        changedByUserId: CANDIDATE_USER_ID,
        note: null,
      },
      tx,
    );
    expect(result.currentStage.code).toBe('WITHDRAWN');
    expect(mocks.realtime.applicationChanged.mock.calls).toEqual([
      ['application-1', 'applications'],
      ['application-1', 'activity'],
    ]);
    expect(result.application.withdrawnAt).toBeInstanceOf(Date);
  });

  it('cancels future interviews inside the withdrawal transaction', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.cancelFutureScheduledForApplication.mockResolvedValue([
      { interviewId: 7n, scheduleRevision: 3, eventPublicId: 'event-7' },
    ]);

    await service.withdraw('application-1', CANDIDATE_USER_ID);

    expect(mocks.cancelFutureScheduledForApplication).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      CANDIDATE_USER_ID,
      expect.any(Date),
      tx,
    );
    expect(
      mocks.cancelFutureScheduledForApplication.mock.invocationCallOrder[0],
    ).toBeGreaterThan(mocks.createHistory.mock.invocationCallOrder[0]!);
    expect(mocks.recordNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'interview-event/event-7/CANCELLED',
        type: 'INTERVIEW_CANCELLED',
        companyId: COMPANY_INTERNAL_ID,
        payload: { scheduleRevision: 3 },
      }),
      tx,
    );
    expect(mocks.realtime.applicationChanged).toHaveBeenCalledWith(
      'application-1',
      'interviews',
    );
  });

  it('rolls the withdrawal back with a failing interview cancellation', async () => {
    const { service, mocks } = createMocks();
    mocks.cancelFutureScheduledForApplication.mockRejectedValue(
      new Error('db down'),
    );
    await expect(
      service.withdraw('application-1', CANDIDATE_USER_ID),
    ).rejects.toThrow('db down');
    expect(mocks.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('does not hint when the withdrawal is rejected', async () => {
    const { service, mocks } = createMocks();
    mocks.lockCandidateOwnedByPublicId.mockImplementation(async () => false);
    await expect(
      service.withdraw('application-1', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('returns 404 when candidate does not own application', async () => {
    const { service, mocks } = createMocks();
    mocks.lockCandidateOwnedByPublicId.mockImplementation(async () => false);

    await expect(
      service.withdraw('application-other', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.withdrawApplication).not.toHaveBeenCalled();
  });

  it('rejects withdrawing twice', async () => {
    const { service, mocks } = createMocks();
    mocks.findCandidateOwnedByPublicIdWithStage.mockImplementation(
      async () => ({
        ...applicationWithStage('WITHDRAWN'),
        withdrawnAt: NOW,
      }),
    );

    await expect(
      service.withdraw('application-1', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.withdrawApplication).not.toHaveBeenCalled();
  });

  it('rejects withdrawal from terminal recruiter outcome', async () => {
    const { service, mocks } = createMocks();
    mocks.findCandidateOwnedByPublicIdWithStage.mockImplementation(async () =>
      applicationWithStage('REJECTED'),
    );

    await expect(
      service.withdraw('application-1', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.withdrawApplication).not.toHaveBeenCalled();
  });

  it('fails if WITHDRAWN system stage is missing', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByCode.mockImplementation(async (code) =>
      code === 'WITHDRAWN' ? null : stage(code),
    );

    await expect(
      service.withdraw('application-1', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe('ApplicationsService - recruiter read', () => {
  it('rejects selected company without ACTIVE membership', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [],
    });
    await expect(
      service.listForRecruiter(
        RECRUITER_ACTOR,
        recruiterQuery({ companyIds: ['company-1'] }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('does not silently broaden missing or inaccessible job selections', async () => {
    const { service, mocks } = createMocks();
    mocks.findCompanyJobByPublicId.mockImplementation(async () => null);
    await expect(
      service.listForRecruiter(
        RECRUITER_ACTOR,
        recruiterQuery({ jobIds: ['job-1'] }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('rejects authorized jobs outside the selected companies', async () => {
    const { service, mocks } = createMocks();
    mocks.findSelectedJob.mockResolvedValueOnce({
      company: { publicId: 'company-2' },
    });
    await expect(
      service.listForRecruiter(
        RECRUITER_ACTOR,
        recruiterQuery({ companyIds: ['company-1'], jobIds: ['job-2'] }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('lists only active system stages for recruiter workflow', async () => {
    const { service, mocks } = createMocks();

    const result = await service.listStagesForRecruiter(
      'company-1',
      RECRUITER_ACTOR,
    );

    expect(mocks.findActiveSystem).toHaveBeenCalledWith();
    expect(result).toEqual([
      expect.objectContaining({ code: 'APPLIED', companyId: null }),
      expect.objectContaining({ code: 'SCREENING', companyId: null }),
    ]);
  });

  it('returns page totals independently from summary and passes one request clock', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterApplications.mockImplementation(async () => [
      application(),
    ]);
    mocks.countRecruiterApplications.mockImplementation(async () => 21);
    const result = await service.listForRecruiter(
      RECRUITER_ACTOR,
      recruiterQuery({
        page: 2,
        stageCodes: ['SCREENING'],
        viewStatus: 'UNSEEN',
      }),
    );
    const repositoryQuery = mocks.findRecruiterApplications.mock.calls[0]![0];
    expect(repositoryQuery).toMatchObject({
      actor: RECRUITER_ACTOR,
      stageCodes: ['SCREENING'],
      viewStatus: 'UNSEEN',
      skip: 20,
      take: 20,
      now: expect.any(Date),
    });
    expect(mocks.summarizeApplications).toHaveBeenCalledWith(repositoryQuery);
    expect(result.summary.all).toBe(41);
    expect(result.pagination).toEqual({
      page: 2,
      limit: 20,
      total: 21,
      totalPages: 2,
    });
    expect(result.jobVersions).toEqual([]);
    expect(result.ranking.enabled).toBe(false);
  });

  it.each([
    { sortBy: 'MATCH_SCORE' as const },
    { minScore: 0 },
    { jobIds: ['job-1'], minScore: 10 },
    { jobIds: ['job-1', 'job-2'], jobVersionId: 'job-version-1', minScore: 10 },
  ])(
    'requires exactly one job and an explicit version for score controls: %j',
    async (query) => {
      const { service, mocks } = createMocks();
      await expect(
        service.listForRecruiter(RECRUITER_ACTOR, recruiterQuery(query)),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
    },
  );

  it('rejects a foreign version instead of auto-selecting the published version', async () => {
    const { service, mocks } = createMocks();
    await expect(
      service.listForRecruiter(
        RECRUITER_ACTOR,
        recruiterQuery({
          jobIds: ['job-1'],
          jobVersionId: 'foreign',
          sortBy: 'MATCH_SCORE',
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('returns version choices in single-job scope without enabling ranking', async () => {
    const { service } = createMocks();
    const result = await service.listForRecruiter(
      RECRUITER_ACTOR,
      recruiterQuery({ jobIds: ['job-1'] }),
    );
    expect(result.jobVersions).toHaveLength(1);
    expect(result.ranking.enabled).toBe(false);
  });

  it('passes version-compatible current Hybrid ranking eligibility to the repository', async () => {
    const { service, mocks } = createMocks();
    const result = await service.listForRecruiter(
      RECRUITER_ACTOR,
      recruiterQuery({
        jobIds: ['job-1'],
        jobVersionId: 'job-version-1',
        sortBy: 'MATCH_SCORE',
        minScore: 0,
      }),
    );
    expect(mocks.findRecruiterApplications).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: RECRUITER_ACTOR,
        jobIds: ['job-1'],
        jobVersionId: JOB_VERSION_INTERNAL_ID,
        sortBy: 'MATCH_SCORE',
        minScore: 0,
        rankingPipelineCode: 'matching-hybrid-v3',
      }),
    );
    expect(result.ranking.enabled).toBe(true);
    expect(result.ranking.jobVersionId).toBe('job-version-1');
  });

  it('records only this recruiter view without touching stage or history', async () => {
    const { service, mocks } = createMocks();
    await expect(
      service.markViewed('company-1', 'application-1', {
        ...REVIEWER_ACTOR,
        publicId: 'user-3',
      }),
    ).resolves.toEqual({ firstViewedAt: NOW, lastViewedAt: NOW });
    // Seen state is personal: only the viewing actor is hinted, never the application audience.
    expect(mocks.realtime.publish).toHaveBeenCalledWith({
      resource: 'applications',
      entityId: 'application-1',
      audience: { kind: 'user', userId: 'user-3' },
    });
    expect(mocks.realtime.applicationChanged).not.toHaveBeenCalled();
    expect(mocks.markViewed).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      REVIEWER_USER_ID,
      expect.any(Date),
    );
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
    expect(mocks.createHistory).not.toHaveBeenCalled();
  });

  it('does not mark another company application viewed', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterOwnedByPublicIdWithStage.mockImplementation(
      async () => null,
    );
    await expect(
      service.markViewed('company-1', 'other', {
        ...RECRUITER_ACTOR,
        publicId: 'user-2',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.realtime.publish).not.toHaveBeenCalled();
    expect(mocks.markViewed).not.toHaveBeenCalled();
  });

  it('returns recruiter detail with internal history', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterHistory.mockImplementation(async () => [
      { id: 'history-1', note: 'Passed screening' },
    ]);

    const result = await service.getForRecruiter(
      'company-1',
      'application-1',
      RECRUITER_ACTOR,
    );

    expect(mocks.findRecruiterOwnedByPublicIdWithDetail).toHaveBeenCalledWith(
      'application-1',
      COMPANY_INTERNAL_ID,
    );
    expect(mocks.findRecruiterHistory).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
    );
    expect(result.history).toHaveLength(1);
  });

  it('does not reveal application from another company', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterOwnedByPublicIdWithDetail.mockImplementation(
      async () => null,
    );

    await expect(
      service.getForRecruiter(
        'company-1',
        'application-company-2',
        RECRUITER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses the manage roles, skips history and blocks REVIEWER for mutation lookups', async () => {
    const { service, mocks } = createMocks();
    await expect(
      service.getForRecruiterManage(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toBeDefined();
    expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
      RECRUITER_ACTOR,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER'],
    );
    expect(mocks.findRecruiterHistory).not.toHaveBeenCalled();

    mocks.findRecruiterOwnedByPublicIdWithDetail.mockClear();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role: 'REVIEWER', status: 'ACTIVE' }],
    });
    await expect(
      service.getForRecruiterManage(
        'company-1',
        'application-1',
        REVIEWER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.findRecruiterOwnedByPublicIdWithDetail).not.toHaveBeenCalled();
  });
});

describe('ApplicationsService - recruiter stage workflow', () => {
  it('allows APPLIED -> SCREENING and appends audit history', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('SCREENING'),
    );

    const result = await service.changeStage(
      'company-1',
      'application-1',
      RECRUITER_ACTOR,
      {
        stageId: 'stage-screening',
        note: 'Passed initial review',
      },
    );

    expect(mocks.lockRecruiterOwnedByPublicId).toHaveBeenCalledWith(
      'application-1',
      COMPANY_INTERNAL_ID,
      tx,
    );
    expect(mocks.updateCurrentStage).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      stage('SCREENING').id,
      tx,
    );
    expect(mocks.createHistory).toHaveBeenCalledWith(
      {
        applicationId: APPLICATION_INTERNAL_ID,
        fromStageId: stage('APPLIED').id,
        toStageId: stage('SCREENING').id,
        changedByUserId: RECRUITER_USER_ID,
        note: 'Passed initial review',
      },
      tx,
    );
    expect(result.currentStage.code).toBe('SCREENING');
    expect(mocks.realtime.applicationChanged.mock.calls).toEqual([
      ['application-1', 'applications'],
      ['application-1', 'activity'],
    ]);
  });

  it('does not hint when the stage change is rejected', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () => null);
    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-missing',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('blocks REVIEWER from changing stage', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role: 'REVIEWER', status: 'ACTIVE' }],
    });

    await expect(
      service.changeStage('company-1', 'application-1', REVIEWER_ACTOR, {
        stageId: 'stage-screening',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
      REVIEWER_ACTOR,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER'],
      expect.anything(),
    );
    expect(mocks.lockRecruiterOwnedByPublicId).not.toHaveBeenCalled();
  });

  it('returns 404 for cross-company application mutation', async () => {
    const { service, mocks } = createMocks();
    mocks.lockRecruiterOwnedByPublicId.mockImplementation(async () => false);

    await expect(
      service.changeStage(
        'company-1',
        'application-company-2',
        RECRUITER_ACTOR,
        {
          stageId: 'stage-screening',
        },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects same-stage transition', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('APPLIED'),
    );

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-applied',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
  });

  it('rejects recruiter setting WITHDRAWN', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('WITHDRAWN'),
    );

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-withdrawn',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
  });

  it('rejects stage skipping APPLIED -> INTERVIEW', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('INTERVIEW'),
    );

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-interview',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
  });

  it('rejects transition from terminal stage', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterOwnedByPublicIdWithStage.mockImplementation(async () =>
      applicationWithStage('REJECTED'),
    );

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-screening',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.findActiveSystemByPublicId).not.toHaveBeenCalled();
  });

  it('rejects inactive or invalid target stage', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () => null);

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
        stageId: 'stage-invalid',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires a candidate-facing reason to reject and stores it as history note', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('REJECTED'),
    );

    for (const note of [undefined, '   ', 'too short']) {
      await expect(
        service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
          stageId: 'stage-rejected',
          note,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
    expect(mocks.createHistory).not.toHaveBeenCalled();

    await service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
      stageId: 'stage-rejected',
      note: 'Experience does not match the role requirements.',
    });
    expect(mocks.createHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 'Experience does not match the role requirements.',
      }),
      tx,
    );
  });

  it('cancels future interviews and notifies when a terminal stage is set', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () =>
      stage('REJECTED'),
    );
    mocks.cancelFutureScheduledForApplication.mockResolvedValue([
      { interviewId: 7n, scheduleRevision: 2, eventPublicId: 'event-7' },
      { interviewId: 8n, scheduleRevision: 1, eventPublicId: 'event-8' },
    ]);

    await service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
      stageId: 'stage-rejected',
      note: 'Experience does not match the role requirements.',
    });

    expect(mocks.cancelFutureScheduledForApplication).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      RECRUITER_USER_ID,
      expect.any(Date),
      tx,
    );
    expect(mocks.recordNotification).toHaveBeenCalledWith(
      {
        eventKey: 'interview-event/event-7/CANCELLED',
        type: 'INTERVIEW_CANCELLED',
        actorUserId: RECRUITER_USER_ID,
        companyId: COMPANY_INTERNAL_ID,
        applicationId: APPLICATION_INTERNAL_ID,
        interviewId: 7n,
        payload: { scheduleRevision: 2 },
      },
      tx,
    );
    expect(mocks.recordNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'interview-event/event-8/CANCELLED',
        interviewId: 8n,
      }),
      tx,
    );
    expect(mocks.realtime.applicationChanged).toHaveBeenCalledWith(
      'application-1',
      'interviews',
    );
  });

  it('leaves interviews alone for a non-terminal stage change', async () => {
    const { service, mocks } = createMocks();
    await service.changeStage('company-1', 'application-1', RECRUITER_ACTOR, {
      stageId: 'stage-screening',
    });
    expect(mocks.cancelFutureScheduledForApplication).not.toHaveBeenCalled();
  });
});

describe('ApplicationsService - application-scoped resume access', () => {
  it('opens exact ResumeVersion referenced by Application', async () => {
    const { service, mocks } = createMocks();

    const result = await service.openRecruiterResume(
      'company-1',
      'application-1',
      REVIEWER_ACTOR,
    );

    expect(mocks.findRecruiterResumeTarget).toHaveBeenCalledWith(
      'application-1',
      COMPANY_INTERNAL_ID,
    );
    expect(mocks.openFile).toHaveBeenCalledWith(FILE_OBJECT_INTERNAL_ID);
    expect(result.resumeVersion.id).toBe(RESUME_VERSION_INTERNAL_ID);
    expect(result.fileObject.id).toBe(FILE_OBJECT_INTERNAL_ID);
  });

  it('allows ACTIVE REVIEWER to read application resume', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role: 'REVIEWER', status: 'ACTIVE' }],
    });

    await expect(
      service.openRecruiterResume('company-1', 'application-1', REVIEWER_ACTOR),
    ).resolves.toBeDefined();
    expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
      REVIEWER_ACTOR,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(mocks.openFile).toHaveBeenCalledWith(FILE_OBJECT_INTERNAL_ID);
  });

  it('does not resolve resume from another company application', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterResumeTarget.mockImplementation(async () => null);

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-company-2',
        RECRUITER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it('propagates unavailable FileObject as NotFoundException', async () => {
    const { service, mocks } = createMocks();
    mocks.openFile.mockImplementation(async () => {
      throw new NotFoundException('File object not found');
    });

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects non-active company membership before resolving resume', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [],
    });

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.findRecruiterResumeTarget).not.toHaveBeenCalled();
  });
});

describe('ApplicationsService - recruiter resume profile', () => {
  it('lets an ACTIVE REVIEWER read a recruiter-safe projection and audits it', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValueOnce({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role: 'REVIEWER', status: 'ACTIVE' }],
    });

    const result = await service.getRecruiterResumeProfile(
      'company-1',
      'application-1',
      REVIEWER_ACTOR,
    );

    expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
      REVIEWER_ACTOR,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(result.status).toBe('READY');
    if (result.status !== 'READY') return;
    expect(result.profile).not.toHaveProperty('sensitive');
    expect(result.profile).not.toHaveProperty('quality');
    expect(result.profile.additional.map((item) => item.code)).toEqual([
      'awards',
    ]);
    expect(result.notices).toEqual([]);
    expect(mocks.recordAudit).toHaveBeenCalledWith({
      actorUserId: REVIEWER_USER_ID,
      action: 'CV_VIEWED',
      entityType: 'APPLICATION',
      entityId: 'application-1',
      metadata: { kind: 'PROFILE' },
    });
  });

  it('ignores corrections made after the candidate applied', async () => {
    const { service, mocks } = createMocks();
    await service.getRecruiterResumeProfile(
      'company-1',
      'application-1',
      RECRUITER_ACTOR,
    );
    expect(mocks.readResumeProfile).toHaveBeenCalledWith(
      expect.objectContaining({ id: 80n }),
      { correctionCreatedAtLte: new Date('2026-08-10T00:00:00.000Z') },
    );
  });

  it('adds a partial-extraction notice for rule-only extraction', async () => {
    const { service, mocks } = createMocks();
    const profile = storedProfile();
    profile.quality.extractionPath = 'rule';
    mocks.readResumeProfile.mockResolvedValue({ profile, corrected: false });
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toMatchObject({
      status: 'READY',
      notices: ['PARTIAL_EXTRACTION'],
    });
  });

  it('rejects an application of another company', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterProfileTarget.mockResolvedValue(null);
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-company-2',
        RECRUITER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.recordAudit).not.toHaveBeenCalled();
    expect(mocks.readResumeProfile).not.toHaveBeenCalled();
  });

  it('is UNAVAILABLE when the application has no pinned parse run', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterProfileTarget.mockResolvedValue({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      appliedAt: new Date('2026-08-10T00:00:00.000Z'),
      resumeParseRunId: null,
      resumeVersionId: RESUME_VERSION_INTERNAL_ID,
      resumeVersion: { publicId: 'resume-version-1' },
    });
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
    expect(mocks.readResumeProfile).not.toHaveBeenCalled();
  });

  it('never falls back to a newer run of the same CV when the pinned run has no profile', async () => {
    const { service, mocks } = createMocks();
    mocks.findProfilePointerByParseRunId.mockResolvedValueOnce(null);
    mocks.findLatestProfilePointerByVersion.mockResolvedValue({
      id: 90n,
      profileFileObjectId: 91n,
      sha256: 'b'.repeat(64),
    });
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
    expect(mocks.findLatestProfilePointerByVersion).not.toHaveBeenCalled();
    expect(mocks.readResumeProfile).not.toHaveBeenCalled();
  });

  it('is UNAVAILABLE when the pinned run has no stored profile or it fails to load', async () => {
    const { service, mocks } = createMocks();
    mocks.findProfilePointerByParseRunId.mockResolvedValueOnce(null);
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
    mocks.readResumeProfile.mockRejectedValueOnce(new Error('integrity'));
    await expect(
      service.getRecruiterResumeProfile(
        'company-1',
        'application-1',
        RECRUITER_ACTOR,
      ),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
  });

  it('audits PDF views', async () => {
    const { service, mocks } = createMocks();
    await service.openRecruiterResume(
      'company-1',
      'application-1',
      RECRUITER_ACTOR,
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith({
      actorUserId: RECRUITER_USER_ID,
      action: 'CV_VIEWED',
      entityType: 'APPLICATION',
      entityId: 'application-1',
      metadata: { kind: 'PDF' },
    });
  });
});

describe('ApplicationsService - system admin company access', () => {
  it.each(['ACTIVE', 'SUSPENDED', 'ARCHIVED'])(
    'uses global access without a membership for a %s company',
    async (status) => {
      const { service, mocks, tx } = createMocks();
      mocks.findForAccess.mockResolvedValue({
        id: COMPANY_INTERNAL_ID,
        status,
        memberships: [],
      });
      await service.listForRecruiter(ADMIN_ACTOR, {
        companyIds: ['company-1'],
        page: 1,
        limit: 20,
        viewStatus: 'ALL',
        sortBy: 'APPLIED_AT',
        sortDirection: 'desc',
      });
      await service.listStagesForRecruiter('company-1', ADMIN_ACTOR);
      await service.getForRecruiter('company-1', 'application-1', ADMIN_ACTOR);
      await service.openRecruiterResume(
        'company-1',
        'application-1',
        ADMIN_ACTOR,
      );
      await service.changeStage('company-1', 'application-1', ADMIN_ACTOR, {
        stageId: 'stage-screening',
      });
      expect(mocks.requireCompanyAccess).toHaveBeenCalledTimes(5);
      expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
        ADMIN_ACTOR,
        'company-1',
        ['OWNER', 'ADMIN', 'RECRUITER'],
        tx,
      );
      expect(mocks.findRecruiterOwnedByPublicIdWithDetail).toHaveBeenCalledWith(
        'application-1',
        COMPANY_INTERNAL_ID,
      );
      expect(mocks.findRecruiterResumeTarget).toHaveBeenCalledWith(
        'application-1',
        COMPANY_INTERNAL_ID,
      );
      expect(mocks.openFile).toHaveBeenCalledWith(FILE_OBJECT_INTERNAL_ID);
      expect(mocks.createHistory).toHaveBeenCalledWith(
        expect.objectContaining({ changedByUserId: ADMIN_ACTOR.id }),
        tx,
      );
      expect(mocks.findProfileByUserId).not.toHaveBeenCalled();
    },
  );

  it('does not let an existing REVIEWER membership restrict system admin management', async () => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role: 'REVIEWER', status: 'ACTIVE' }],
    });
    await expect(
      service.changeStage('company-1', 'application-1', ADMIN_ACTOR, {
        stageId: 'stage-screening',
      }),
    ).resolves.toMatchObject({ currentStage: { code: 'SCREENING' } });
  });

  it.each(['list', 'detail', 'resume', 'stage'] as const)(
    'retains the company child predicate for admin %s access',
    async (operation) => {
      const { service, mocks, tx } = createMocks();
      mocks.findForAccess.mockResolvedValue({
        id: COMPANY_INTERNAL_ID,
        status: 'ACTIVE',
        memberships: [],
      });
      mocks.findCompanyJobByPublicId.mockImplementation(async () => null);
      mocks.findRecruiterOwnedByPublicIdWithDetail.mockResolvedValue(null);
      mocks.findRecruiterResumeTarget.mockResolvedValue(null);
      mocks.lockRecruiterOwnedByPublicId.mockResolvedValue(false);
      const operations = {
        list: () =>
          service.listForRecruiter(ADMIN_ACTOR, {
            companyIds: ['company-1'],
            jobIds: ['other-job'],
            page: 1,
            limit: 20,
            viewStatus: 'ALL',
            sortBy: 'APPLIED_AT',
            sortDirection: 'desc',
          }),
        detail: () =>
          service.getForRecruiter(
            'company-1',
            'other-application',
            ADMIN_ACTOR,
          ),
        resume: () =>
          service.openRecruiterResume(
            'company-1',
            'other-application',
            ADMIN_ACTOR,
          ),
        stage: () =>
          service.changeStage('company-1', 'other-application', ADMIN_ACTOR, {
            stageId: 'stage-screening',
          }),
      };
      await expect(operations[operation]()).rejects.toBeInstanceOf(
        NotFoundException,
      );
      if (operation === 'list') {
        expect(mocks.findCompanyJobByPublicId).toHaveBeenCalledWith(
          'other-job',
          COMPANY_INTERNAL_ID,
        );
      } else if (operation === 'detail') {
        expect(
          mocks.findRecruiterOwnedByPublicIdWithDetail,
        ).toHaveBeenCalledWith('other-application', COMPANY_INTERNAL_ID);
      } else if (operation === 'resume') {
        expect(mocks.findRecruiterResumeTarget).toHaveBeenCalledWith(
          'other-application',
          COMPANY_INTERNAL_ID,
        );
      } else {
        expect(mocks.lockRecruiterOwnedByPublicId).toHaveBeenCalledWith(
          'other-application',
          COMPANY_INTERNAL_ID,
          tx,
        );
      }
      expect(mocks.openFile).not.toHaveBeenCalled();
      expect(mocks.findRecruiterHistory).not.toHaveBeenCalled();
      expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
      expect(mocks.createHistory).not.toHaveBeenCalled();
    },
  );

  it('does not bypass terminal application lifecycle for an admin', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterOwnedByPublicIdWithStage.mockResolvedValue(
      applicationWithStage('REJECTED'),
    );
    await expect(
      service.changeStage('company-1', 'application-1', ADMIN_ACTOR, {
        stageId: 'stage-screening',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.updateCurrentStage).not.toHaveBeenCalled();
    expect(mocks.createHistory).not.toHaveBeenCalled();
  });

  it('does not let admin rank with a version belonging to another job', async () => {
    const { service, mocks } = createMocks();
    await expect(
      service.listForRecruiter(ADMIN_ACTOR, {
        companyIds: ['company-1'],
        jobIds: ['job-1'],
        jobVersionId: 'other-job-version',
        sortBy: 'MATCH_SCORE',
        page: 1,
        limit: 20,
        viewStatus: 'ALL',
        sortDirection: 'desc',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('keeps candidate ownership scoped to the admin own profile', async () => {
    const { service, mocks } = createMocks();
    mocks.findCandidateOwnedByPublicIdWithDetail.mockResolvedValue(null);
    await expect(
      service.getMine('other-application', ADMIN_ACTOR.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.findProfileByUserId).toHaveBeenCalledWith(ADMIN_ACTOR.id);
    expect(mocks.findCandidateOwnedByPublicIdWithDetail).toHaveBeenCalledWith(
      'other-application',
      CANDIDATE_PROFILE_INTERNAL_ID,
    );
    expect(mocks.requireCompanyAccess).not.toHaveBeenCalled();
  });
});

describe('ApplicationsService - matching mutation policy', () => {
  const setup = (role: 'REVIEWER' | 'RECRUITER') => {
    const { service, mocks } = createMocks();
    mocks.findForAccess.mockResolvedValue({
      id: COMPANY_INTERNAL_ID,
      status: 'ACTIVE',
      memberships: [{ role, status: 'ACTIVE' }],
    });
    const enqueue = jest.fn(async () => ({
      publicId: 'MatchRun0001',
      status: 'PENDING',
      createdAt: NOW,
    }));
    const controller = new MatchingController(
      new MatchingService(service, {} as ApplicationMatchRunsRepository),
      { enqueue } as unknown as ApplicationMatchingService,
    );
    const user = {
      ...(role === 'REVIEWER' ? REVIEWER_ACTOR : RECRUITER_ACTOR),
      publicId: 'Member00001',
      sessionId: 1n,
      sessionPublicId: 'Session00001',
      email: 'member@qa.invalid',
    };
    return { controller, mocks, enqueue, user };
  };

  it.each(['run', 'runSemantic', 'runHybrid'] as const)(
    'rejects an ACTIVE REVIEWER on %s before any lookup or queue work',
    async (method) => {
      const { controller, mocks, enqueue, user } = setup('REVIEWER');
      await expect(
        controller[method](user, 'company-1', 'application-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mocks.requireCompanyAccess).toHaveBeenCalledWith(
        user,
        'company-1',
        ['OWNER', 'ADMIN', 'RECRUITER'],
      );
      expect(
        mocks.findRecruiterOwnedByPublicIdWithDetail,
      ).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
    },
  );

  it('lets an ACTIVE RECRUITER start a run after the manage check', async () => {
    const { controller, mocks, enqueue, user } = setup('RECRUITER');
    await expect(
      controller.runHybrid(user, 'company-1', 'application-1'),
    ).resolves.toMatchObject({ runId: 'MatchRun0001', status: 'PENDING' });
    expect(mocks.requireCompanyAccess.mock.invocationCallOrder[0]).toBeLessThan(
      enqueue.mock.invocationCallOrder[0],
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ id: APPLICATION_INTERNAL_ID }),
      'hybrid',
      { userInitiated: true },
    );
  });
});
