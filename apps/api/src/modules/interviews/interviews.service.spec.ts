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

function interview(overrides: Record<string, unknown> = {}) {
  return {
    id: 'interview-1',
    applicationId: 'application-1',
    scheduledByUserId: 'recruiter-1',
    interviewerUserId: 'recruiter-1',
    startsAt: STARTS_AT,
    endsAt: ENDS_AT,
    timezone: 'Asia/Ho_Chi_Minh',
    status: 'SCHEDULED',
    cancelledAt: null,
    createdAt: STARTS_AT,
    updatedAt: STARTS_AT,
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
    requireActiveMembership: jest.fn(async () => ({ role: 'RECRUITER' })),
  } as unknown as CompanyAccessService;
  const repository = {
    findApplicationForCompany: jest.fn(async () => ({
      id: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: false },
    })),
    findCandidateApplication: jest.fn(async () => ({ id: 'application-1' })),
    listByApplication: jest.fn(async () => [interview()]),
    findForCompany: jest.fn(async () => interview()),
    findOverlap: jest.fn(async () => null),
    lockInterviewer: jest.fn(async () => true),
    create: jest.fn(async () => interview()),
    reschedule: jest.fn(async () => interview()),
    cancel: jest.fn(async () => interview({ status: 'CANCELLED' })),
    createEvent: jest.fn(async () => ({ id: 'event-1' })),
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
      service.listForRecruiter('company-1', 'application-1', 'recruiter-1'),
    ).resolves.toHaveLength(1);
    expect(companyAccessService.requireActiveMembership).toHaveBeenCalledWith(
      'recruiter-1',
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(repository.findApplicationForCompany).toHaveBeenCalledWith(
      'application-1',
      'company-1',
    );
  });

  it('does not expose another candidate application interviews', async () => {
    const { service, repository } = createMocks();
    jest
      .mocked(repository.findCandidateApplication)
      .mockResolvedValueOnce(null);
    await expect(
      service.listForCandidate('application-1', 'candidate-other'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.listByApplication).not.toHaveBeenCalled();
  });

  it('creates schedule and immutable event under one transaction', async () => {
    const { service, repository } = createMocks();
    await service.create('company-1', 'application-1', 'recruiter-1', {
      startsAt: STARTS_AT.toISOString(),
      endsAt: ENDS_AT.toISOString(),
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(repository.create).toHaveBeenCalledWith(
      'application-1',
      'recruiter-1',
      STARTS_AT,
      ENDS_AT,
      'Asia/Ho_Chi_Minh',
      expect.anything(),
    );
    expect(repository.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        interviewId: 'interview-1',
        actorUserId: 'recruiter-1',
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
        id: 'application-1',
        withdrawnAt: new Date(),
        currentStage: { isTerminal: false },
      });
    await expect(
      closed.service.create('company-1', 'application-1', 'recruiter-1', {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const overlap = createMocks();
    jest
      .mocked(overlap.repository.findOverlap)
      .mockResolvedValueOnce({ id: 'interview-other' });
    await expect(
      overlap.service.create('company-1', 'application-1', 'recruiter-1', {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects inverted schedules', async () => {
    const { service } = createMocks();
    await expect(
      service.create('company-1', 'application-1', 'recruiter-1', {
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
        'recruiter-1',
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
      'recruiter-1',
      {
        reason: 'Scheduling conflict',
      },
    );
    expect(repository.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'CANCELLED',
        actorUserId: 'recruiter-1',
        note: 'Scheduling conflict',
      }),
      expect.anything(),
    );
  });
});
