import { describe, expect, it, jest } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { CompanyAccessService } from '../companies/company-access.service';
import type { InterviewsRepository } from './interviews.repository';
import { InterviewsService } from './interviews.service';

const STARTS_AT = new Date('2026-09-14T02:00:00.000Z');
const ENDS_AT = new Date('2026-09-14T03:00:00.000Z');
const RECRUITER_USER_ID = 2n;
const CANDIDATE_USER_ID = 3n;
const COMPANY_INTERNAL_ID = 10n;
const APPLICATION_INTERNAL_ID = 20n;
const INTERVIEW_INTERNAL_ID = 30n;

function interview(overrides: Record<string, unknown> = {}) {
  return {
    id: INTERVIEW_INTERNAL_ID,
    publicId: 'interview-1',
    applicationId: APPLICATION_INTERNAL_ID,
    scheduledByUserId: RECRUITER_USER_ID,
    interviewerUserId: RECRUITER_USER_ID,
    startsAt: STARTS_AT,
    endsAt: ENDS_AT,
    timezone: 'Asia/Ho_Chi_Minh',
    status: 'SCHEDULED',
    cancelledAt: null,
    createdAt: STARTS_AT,
    updatedAt: STARTS_AT,
    application: { publicId: 'application-1' },
    scheduledBy: { publicId: 'recruiter-1' },
    interviewer: { publicId: 'recruiter-1' },
    events: [],
    ...overrides,
  };
}

function createMocks() {
  const tx = {};
  const prisma = {
    $transaction: jest.fn(async (callback: (value: unknown) => unknown) =>
      callback(tx),
    ),
  } as unknown as PrismaService;
  const companyAccessService = {
    requireActiveMembership: jest.fn(async () => ({
      role: 'RECRUITER',
      company: { id: COMPANY_INTERNAL_ID },
    })),
  } as unknown as CompanyAccessService;
  const repository = {
    findApplicationForCompany: jest.fn(async () => ({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: false },
    })),
    findCandidateApplication: jest.fn(async () => ({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
    })),
    listByApplication: jest.fn(async () => [interview()]),
    listRecruiterStageActivity: jest.fn(async () => []),
    listCandidateStageActivity: jest.fn(async () => []),
    listRecruiterInterviewActivity: jest.fn(async () => []),
    listCandidateInterviewActivity: jest.fn(async () => []),
    findForCompany: jest.fn(async () => interview()),
    findOverlap: jest.fn(async () => null),
    lockInterviewer: jest.fn(async () => true),
    create: jest.fn(async () => interview()),
    reschedule: jest.fn(async () => interview()),
    cancel: jest.fn(async () => interview({ status: 'CANCELLED' })),
    createEvent: jest.fn(async () => ({ id: 40n })),
    findByIdForCompany: jest.fn(async () => interview()),
  } as unknown as InterviewsRepository;
  return {
    service: new InterviewsService(prisma, companyAccessService, repository),
    prisma,
    companyAccessService,
    repository,
  };
}

describe('InterviewsService', () => {
  it('requires company view membership before recruiter listing', async () => {
    const { service, companyAccessService, repository } = createMocks();
    await expect(
      service.listForRecruiter('company-1', 'application-1', RECRUITER_USER_ID),
    ).resolves.toHaveLength(1);
    expect(companyAccessService.requireActiveMembership).toHaveBeenCalledWith(
      RECRUITER_USER_ID,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(repository.findApplicationForCompany).toHaveBeenCalledWith(
      'application-1',
      COMPANY_INTERNAL_ID,
    );
  });

  it('does not expose another candidate application interviews', async () => {
    const { service, repository } = createMocks();
    jest
      .mocked(repository.findCandidateApplication)
      .mockResolvedValueOnce(null);
    await expect(
      service.listForCandidate('application-1', CANDIDATE_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.listByApplication).not.toHaveBeenCalled();
  });

  it('merges recruiter stage and interview activity newest first with attribution', async () => {
    const { service, companyAccessService, repository } = createMocks();
    jest.mocked(repository.listRecruiterStageActivity).mockResolvedValueOnce([
      {
        id: 201n,
        applicationId: APPLICATION_INTERNAL_ID,
        fromStageId: null,
        toStageId: 101n,
        changedByUserId: RECRUITER_USER_ID,
        note: 'Imported application',
        createdAt: new Date('2026-09-12T01:00:00.000Z'),
        fromStage: null,
        toStage: {
          id: 101n,
          publicId: 'stage-applied',
          companyId: null,
          code: 'APPLIED',
          name: 'Applied',
          ordinal: 10,
          isTerminal: false,
          terminalOutcome: null,
          isActive: true,
          createdAt: STARTS_AT,
          updatedAt: STARTS_AT,
        },
        changedBy: {
          publicId: 'recruiter-1',
          email: 'recruiter@example.com',
        },
      },
    ] as never);
    jest
      .mocked(repository.listRecruiterInterviewActivity)
      .mockResolvedValueOnce([
        {
          id: 202n,
          eventType: 'SCHEDULED',
          startsAt: STARTS_AT,
          endsAt: ENDS_AT,
          timezone: 'Asia/Ho_Chi_Minh',
          note: 'Bring portfolio',
          createdAt: new Date('2026-09-12T02:00:00.000Z'),
          interview: { publicId: 'interview-1', status: 'SCHEDULED' },
          actor: {
            publicId: 'recruiter-1',
            email: 'recruiter@example.com',
          },
        },
      ] as never);

    const result = await service.listActivityForRecruiter(
      'company-1',
      'application-1',
      RECRUITER_USER_ID,
    );

    expect(companyAccessService.requireActiveMembership).toHaveBeenCalledWith(
      RECRUITER_USER_ID,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(result.map((event) => event.id)).toEqual([
      'interview:202',
      'stage:201',
    ]);
    expect(result[0]).toMatchObject({
      eventType: 'INTERVIEW_SCHEDULED',
      actor: { id: 'recruiter-1', email: 'recruiter@example.com' },
      note: 'Bring portfolio',
    });
  });

  it('keeps candidate activity free of recruiter identity and internal notes', async () => {
    const { service, repository } = createMocks();
    jest
      .mocked(repository.listCandidateInterviewActivity)
      .mockResolvedValueOnce([
        {
          id: 203n,
          eventType: 'CANCELLED',
          startsAt: null,
          endsAt: null,
          timezone: null,
          createdAt: new Date('2026-09-12T02:00:00.000Z'),
          interview: { publicId: 'interview-1', status: 'CANCELLED' },
        },
      ] as never);

    const result = await service.listActivityForCandidate(
      'application-1',
      CANDIDATE_USER_ID,
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      eventType: 'INTERVIEW_CANCELLED',
      interview: { id: 'interview-1', status: 'CANCELLED' },
    });
    expect(result[0]).not.toHaveProperty('actor');
    expect(result[0]).not.toHaveProperty('note');
  });

  it('creates schedule and immutable event under one transaction', async () => {
    const { service, repository } = createMocks();
    await service.create('company-1', 'application-1', RECRUITER_USER_ID, {
      startsAt: STARTS_AT.toISOString(),
      endsAt: ENDS_AT.toISOString(),
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(repository.create).toHaveBeenCalledWith(
      APPLICATION_INTERNAL_ID,
      RECRUITER_USER_ID,
      STARTS_AT,
      ENDS_AT,
      'Asia/Ho_Chi_Minh',
      expect.anything(),
    );
    expect(repository.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        interviewId: INTERVIEW_INTERNAL_ID,
        actorUserId: RECRUITER_USER_ID,
        eventType: 'SCHEDULED',
      }),
      expect.anything(),
    );
  });

  it('rejects closed applications and interviewer overlaps', async () => {
    const closed = createMocks();
    jest
      .mocked(closed.repository.findApplicationForCompany)
      .mockResolvedValueOnce({
        id: APPLICATION_INTERNAL_ID,
        publicId: 'application-1',
        withdrawnAt: new Date(),
        currentStage: { isTerminal: false },
      });
    await expect(
      closed.service.create('company-1', 'application-1', RECRUITER_USER_ID, {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const overlap = createMocks();
    jest
      .mocked(overlap.repository.findOverlap)
      .mockResolvedValueOnce({ id: 999n });
    await expect(
      overlap.service.create('company-1', 'application-1', RECRUITER_USER_ID, {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects inverted schedules', async () => {
    const { service } = createMocks();
    await expect(
      service.create('company-1', 'application-1', RECRUITER_USER_ID, {
        startsAt: ENDS_AT.toISOString(),
        endsAt: STARTS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects rescheduling a cancelled interview', async () => {
    const { service, repository } = createMocks();
    jest
      .mocked(repository.findForCompany)
      .mockResolvedValueOnce(interview({ status: 'CANCELLED' }) as never);
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        RECRUITER_USER_ID,
        {
          startsAt: STARTS_AT.toISOString(),
          endsAt: ENDS_AT.toISOString(),
          timezone: 'UTC',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('records cancellation reason in recruiter-only event history', async () => {
    const { service, repository } = createMocks();
    await service.cancel(
      'company-1',
      'application-1',
      'interview-1',
      RECRUITER_USER_ID,
      {
        reason: 'Scheduling conflict',
      },
    );
    expect(repository.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'CANCELLED',
        actorUserId: RECRUITER_USER_ID,
        note: 'Scheduling conflict',
      }),
      expect.anything(),
    );
  });
});
