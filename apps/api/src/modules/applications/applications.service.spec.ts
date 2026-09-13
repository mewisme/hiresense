import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { Readable } from 'node:stream';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { FileStorageService } from '../files/file-storage.service';
import { ApplicationsService } from './applications.service';
import { ApplicationCandidatesRepository } from './repositories/application-candidates.repository';
import { ApplicationCompanyMembershipsRepository } from './repositories/application-company-memberships.repository';
import { ApplicationJobsRepository } from './repositories/application-jobs.repository';
import { ApplicationStageHistoryRepository } from './repositories/application-stage-history.repository';
import { ApplicationsRepository } from './repositories/applications.repository';
import { RecruitmentStagesRepository } from './repositories/recruitment-stages.repository';
import type { SystemRecruitmentStageCode } from './types/recruitment-stage.type';

const NOW = new Date('2026-08-18T00:00:00.000Z');
const CANDIDATE_USER_ID = 1n;
const RECRUITER_USER_ID = 2n;
const REVIEWER_USER_ID = 3n;
const COMPANY_INTERNAL_ID = 10n;
const JOB_INTERNAL_ID = 20n;
const JOB_VERSION_INTERNAL_ID = 21n;
const CANDIDATE_PROFILE_INTERNAL_ID = 30n;
const RESUME_VERSION_INTERNAL_ID = 40n;
const APPLICATION_INTERNAL_ID = 50n;
const FILE_OBJECT_INTERNAL_ID = 60n;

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
}

interface MockMembership {
  role: string;
  status: string;
  company: { id: bigint };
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
  const findMembership = jest.fn<() => Promise<MockMembership | null>>();
  findMembership.mockImplementation(async () => ({
    role: 'RECRUITER',
    status: 'ACTIVE',
    company: { id: COMPANY_INTERNAL_ID },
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
  const findByCandidateProfileId = jest.fn();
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
  findByCandidateProfileId.mockImplementation(async () => [application()]);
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

  const prisma = { $transaction: transaction } as unknown as PrismaService;
  const fileStorageService = {
    open: openFile,
  } as unknown as FileStorageService;
  const applicationCandidatesRepository = {
    findProfileByUserId,
    lockOwnedResumeVersion,
  } as unknown as ApplicationCandidatesRepository;
  const applicationCompanyMembershipsRepository = {
    findByCompanyPublicIdAndUser: findMembership,
  } as unknown as ApplicationCompanyMembershipsRepository;
  const applicationJobsRepository = {
    lockPublishedByPublicId,
    findCompanyJobByPublicId,
  } as unknown as ApplicationJobsRepository;
  const applicationsRepository = {
    findByJobAndCandidate,
    create: createApplication,
    findByCandidateProfileId,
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

  const service = new ApplicationsService(
    prisma,
    fileStorageService,
    applicationCompanyMembershipsRepository,
    applicationsRepository,
    recruitmentStagesRepository,
    applicationStageHistoryRepository,
    applicationCandidatesRepository,
    applicationJobsRepository,
  );

  return {
    tx,
    service,
    mocks: {
      transaction,
      findProfileByUserId,
      lockOwnedResumeVersion,
      findMembership,
      lockPublishedByPublicId,
      findCompanyJobByPublicId,
      findByJobAndCandidate,
      createApplication,
      findByCandidateProfileId,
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
      findActiveSystemByCode,
      findActiveSystemByPublicId,
      findActiveSystem,
      findActiveForCompanyByPublicId,
      createHistory,
      findCandidateHistory,
      findRecruiterHistory,
      openFile,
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
    const result = await service.listMine(CANDIDATE_USER_ID);

    expect(mocks.findByCandidateProfileId).toHaveBeenCalledWith(
      CANDIDATE_PROFILE_INTERNAL_ID,
    );
    expect(result).toHaveLength(1);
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
    expect(result.application.withdrawnAt).toBeInstanceOf(Date);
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
  it('rejects recruiter without ACTIVE company membership', async () => {
    const { service, mocks } = createMocks();
    mocks.findMembership.mockImplementation(async () => null);

    await expect(
      service.listForRecruiter('company-1', 'job-1', RECRUITER_USER_ID, {
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.findCompanyJobByPublicId).not.toHaveBeenCalled();
  });

  it('returns 404 when requested Job does not belong to company', async () => {
    const { service, mocks } = createMocks();
    mocks.findCompanyJobByPublicId.mockImplementation(async () => null);

    await expect(
      service.listForRecruiter(
        'company-1',
        'job-company-2',
        RECRUITER_USER_ID,
        {
          page: 1,
          limit: 20,
        },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('rejects invalid stage filter', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () => null);

    await expect(
      service.listForRecruiter('company-1', 'job-1', RECRUITER_USER_ID, {
        stageId: '0198f4e1-7c2a-7bcd-8123-123456789abc',
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists only active system stages for recruiter workflow', async () => {
    const { service, mocks } = createMocks();

    const result = await service.listStagesForRecruiter(
      'company-1',
      RECRUITER_USER_ID,
    );

    expect(mocks.findActiveSystem).toHaveBeenCalledWith();
    expect(result).toEqual([
      expect.objectContaining({ code: 'APPLIED', companyId: null }),
      expect.objectContaining({ code: 'SCREENING', companyId: null }),
    ]);
  });

  it('returns paginated recruiter application list', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterApplications.mockImplementation(async () => [
      application(),
    ]);
    mocks.countRecruiterApplications.mockImplementation(async () => 41);

    const result = await service.listForRecruiter(
      'company-1',
      'job-1',
      RECRUITER_USER_ID,
      {
        stageId: '0198f4e1-7c2a-7bcd-8123-123456789abc',
        page: 2,
        limit: 20,
      },
    );

    expect(mocks.findRecruiterApplications).toHaveBeenCalledWith(
      JOB_INTERNAL_ID,
      COMPANY_INTERNAL_ID,
      {
        stageId: stage('SCREENING').id,
        jobVersionId: undefined,
        sortBy: 'APPLIED_AT',
        sortDirection: 'desc',
        rankingPipelineCode: 'matching-hybrid-v2',
        skip: 20,
        take: 20,
      },
    );
    expect(result.pagination).toEqual({
      page: 2,
      limit: 20,
      total: 41,
      totalPages: 3,
    });
  });

  it('requires an explicit JobVersion when ranking by match score', async () => {
    const { service, mocks } = createMocks();

    await expect(
      service.listForRecruiter('company-1', 'job-1', RECRUITER_USER_ID, {
        sortBy: 'MATCH_SCORE',
        sortDirection: 'desc',
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('rejects a JobVersion that does not belong to the requested Job', async () => {
    const { service, mocks } = createMocks();

    await expect(
      service.listForRecruiter('company-1', 'job-1', RECRUITER_USER_ID, {
        jobVersionId: 'job-version-other',
        sortBy: 'MATCH_SCORE',
        sortDirection: 'desc',
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.findRecruiterApplications).not.toHaveBeenCalled();
  });

  it('passes version-compatible ranking semantics to the repository', async () => {
    const { service, mocks } = createMocks();

    const result = await service.listForRecruiter(
      'company-1',
      'job-1',
      RECRUITER_USER_ID,
      {
        jobVersionId: 'job-version-1',
        sortBy: 'MATCH_SCORE',
        sortDirection: 'desc',
        page: 1,
        limit: 20,
      },
    );

    expect(mocks.findRecruiterApplications).toHaveBeenCalledWith(
      JOB_INTERNAL_ID,
      COMPANY_INTERNAL_ID,
      {
        stageId: undefined,
        jobVersionId: JOB_VERSION_INTERNAL_ID,
        sortBy: 'MATCH_SCORE',
        sortDirection: 'desc',
        rankingPipelineCode: 'matching-hybrid-v2',
        skip: 0,
        take: 20,
      },
    );
    expect(result.ranking).toEqual({
      enabled: true,
      jobVersionId: 'job-version-1',
      pipelineCode: 'matching-hybrid-v2',
      sortDirection: 'desc',
    });
    expect(result.jobVersions).toHaveLength(1);
  });

  it('returns recruiter detail with internal history', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterHistory.mockImplementation(async () => [
      { id: 'history-1', note: 'Passed screening' },
    ]);

    const result = await service.getForRecruiter(
      'company-1',
      'application-1',
      RECRUITER_USER_ID,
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
        RECRUITER_USER_ID,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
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
      RECRUITER_USER_ID,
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
  });

  it('blocks REVIEWER from changing stage', async () => {
    const { service, mocks } = createMocks();
    mocks.findMembership.mockImplementation(async () => ({
      role: 'REVIEWER',
      status: 'ACTIVE',
    }));

    await expect(
      service.changeStage('company-1', 'application-1', REVIEWER_USER_ID, {
        stageId: 'stage-screening',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.lockRecruiterOwnedByPublicId).not.toHaveBeenCalled();
  });

  it('returns 404 for cross-company application mutation', async () => {
    const { service, mocks } = createMocks();
    mocks.lockRecruiterOwnedByPublicId.mockImplementation(async () => false);

    await expect(
      service.changeStage(
        'company-1',
        'application-company-2',
        RECRUITER_USER_ID,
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
      service.changeStage('company-1', 'application-1', RECRUITER_USER_ID, {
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
      service.changeStage('company-1', 'application-1', RECRUITER_USER_ID, {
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
      service.changeStage('company-1', 'application-1', RECRUITER_USER_ID, {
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
      service.changeStage('company-1', 'application-1', RECRUITER_USER_ID, {
        stageId: 'stage-screening',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mocks.findActiveSystemByPublicId).not.toHaveBeenCalled();
  });

  it('rejects inactive or invalid target stage', async () => {
    const { service, mocks } = createMocks();
    mocks.findActiveSystemByPublicId.mockImplementation(async () => null);

    await expect(
      service.changeStage('company-1', 'application-1', RECRUITER_USER_ID, {
        stageId: 'stage-invalid',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ApplicationsService - application-scoped resume access', () => {
  it('opens exact ResumeVersion referenced by Application', async () => {
    const { service, mocks } = createMocks();

    const result = await service.openRecruiterResume(
      'company-1',
      'application-1',
      REVIEWER_USER_ID,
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
    mocks.findMembership.mockImplementation(async () => ({
      role: 'REVIEWER',
      status: 'ACTIVE',
      company: { id: COMPANY_INTERNAL_ID },
    }));

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-1',
        REVIEWER_USER_ID,
      ),
    ).resolves.toBeDefined();
    expect(mocks.openFile).toHaveBeenCalledWith(FILE_OBJECT_INTERNAL_ID);
  });

  it('does not resolve resume from another company application', async () => {
    const { service, mocks } = createMocks();
    mocks.findRecruiterResumeTarget.mockImplementation(async () => null);

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-company-2',
        RECRUITER_USER_ID,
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
        RECRUITER_USER_ID,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects non-active company membership before resolving resume', async () => {
    const { service, mocks } = createMocks();
    mocks.findMembership.mockImplementation(async () => ({
      role: 'RECRUITER',
      status: 'SUSPENDED',
    }));

    await expect(
      service.openRecruiterResume(
        'company-1',
        'application-1',
        RECRUITER_USER_ID,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.findRecruiterResumeTarget).not.toHaveBeenCalled();
  });
});
