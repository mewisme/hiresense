import { describe, expect, it, jest } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type {
  CompanyAccessService,
  CompanyActor,
} from '../companies/company-access.service';
import type { InterviewsRepository } from './interviews.repository';
import { InterviewsService } from './interviews.service';

const STARTS_AT = new Date('2026-09-14T02:00:00.000Z');
const ENDS_AT = new Date('2026-09-14T03:00:00.000Z');
const RECRUITER_USER_ID = 2n;
const RECRUITER_ACTOR: CompanyActor = {
  id: RECRUITER_USER_ID,
  roles: ['RECRUITER'],
};
const ADMIN_ACTOR: CompanyActor = { id: 4n, roles: ['ADMIN'] };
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
    scheduleRevision: 1,
    candidateConfirmedRevision: null,
    candidateConfirmedAt: null,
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
  const tx = {
    interview: {
      findUnique: jest.fn(async () => null),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: (value: unknown) => unknown) =>
      callback(tx),
    ),
  } as unknown as PrismaService;
  const companyAccessService = {
    requireCompanyAccess: jest.fn(async () => ({
      membership: { role: 'RECRUITER' },
      scope: 'COMPANY_MEMBER',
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
    listForCompanyRange: jest.fn(async () => [interview()]),
    listForCandidateRange: jest.fn(async () => [interview()]),
    listRecruiterStageActivity: jest.fn(async () => []),
    listCandidateStageActivity: jest.fn(async () => []),
    listRecruiterInterviewActivity: jest.fn(async () => []),
    listCandidateInterviewActivity: jest.fn(async () => []),
    findForCompany: jest.fn(async () => interview()),
    findOverlap: jest.fn(async () => null),
    lockInterviewer: jest.fn(async () => true),
    lockApplicationById: jest.fn(async () => true),
    lockInterviewById: jest.fn(async () => true),
    findCandidateInterviewForConfirmation: jest.fn(async () => ({
      ...interview(),
      application: {
        id: APPLICATION_INTERNAL_ID,
        publicId: 'application-1',
        withdrawnAt: null,
        currentStage: { isTerminal: false },
      },
    })),
    confirmCandidate: jest.fn(async () =>
      interview({
        candidateConfirmedRevision: 1,
        candidateConfirmedAt: new Date(),
      }),
    ),
    create: jest.fn(async () => interview()),
    reschedule: jest.fn(async () => interview()),
    cancel: jest.fn(async () => interview({ status: 'CANCELLED' })),
    createEvent: jest.fn(async () => ({ id: 40n })),
    findByIdForCompany: jest.fn(async () => interview()),
  } as unknown as InterviewsRepository;
  const realtime = { applicationChanged: jest.fn(async () => undefined) };
  return {
    service: new InterviewsService(
      prisma,
      companyAccessService,
      repository,
      realtime as unknown as DomainRealtimePublisher,
    ),
    prisma,
    companyAccessService,
    repository,
    realtime,
  };
}

describe('InterviewsService', () => {
  it('requires company view membership before recruiter listing', async () => {
    const { service, companyAccessService, repository } = createMocks();
    await expect(
      service.listForRecruiter('company-1', 'application-1', RECRUITER_ACTOR),
    ).resolves.toHaveLength(1);
    expect(companyAccessService.requireCompanyAccess).toHaveBeenCalledWith(
      RECRUITER_ACTOR,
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
        publicId: 'stage-history-201',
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
      RECRUITER_ACTOR,
    );

    expect(companyAccessService.requireCompanyAccess).toHaveBeenCalledWith(
      RECRUITER_ACTOR,
      'company-1',
      ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
    );
    expect(result.map((event) => event.id)).toEqual([
      'interview:interview-1-2026-09-12T02:00:00.000Z',
      'stage:stage-history-201',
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
    await service.create('company-1', 'application-1', RECRUITER_ACTOR, {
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

  it('hints interviews, activity and applications only after the create transaction commits', async () => {
    const { service, prisma, realtime } = createMocks();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    jest.mocked(prisma.$transaction).mockImplementation((async (
      callback: (value: unknown) => unknown,
    ) => {
      const value = await callback({});
      await gate;
      return value;
    }) as never);
    const creating = service.create(
      'company-1',
      'application-1',
      RECRUITER_ACTOR,
      {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'Asia/Ho_Chi_Minh',
      },
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(realtime.applicationChanged).not.toHaveBeenCalled();
    release();
    await creating;
    expect(realtime.applicationChanged.mock.calls).toEqual([
      ['application-1', 'interviews'],
      ['application-1', 'activity'],
      ['application-1', 'applications'],
    ]);
  });

  it('does not hint when the create transaction fails', async () => {
    const { service, repository, realtime } = createMocks();
    jest
      .mocked(repository.findOverlap)
      .mockResolvedValueOnce({ id: 99n } as never);
    await expect(
      service.create('company-1', 'application-1', RECRUITER_ACTOR, {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(realtime.applicationChanged).not.toHaveBeenCalled();
  });

  it('rejects closed applications and interviewer overlaps', async () => {
    const closed = createMocks();
    jest.mocked(closed.repository.findApplicationForCompany).mockResolvedValue({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      withdrawnAt: new Date(),
      currentStage: { isTerminal: false },
    });
    await expect(
      closed.service.create('company-1', 'application-1', RECRUITER_ACTOR, {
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
      overlap.service.create('company-1', 'application-1', RECRUITER_ACTOR, {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects inverted schedules', async () => {
    const { service } = createMocks();
    await expect(
      service.create('company-1', 'application-1', RECRUITER_ACTOR, {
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
      .mockResolvedValue(interview({ status: 'CANCELLED' }) as never);
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        RECRUITER_ACTOR,
        {
          startsAt: STARTS_AT.toISOString(),
          endsAt: ENDS_AT.toISOString(),
          timezone: 'UTC',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects rescheduling for closed or withdrawn applications', async () => {
    const { service, repository } = createMocks();
    jest.mocked(repository.findApplicationForCompany).mockResolvedValue({
      id: 101n,
      publicId: 'application-1',
      withdrawnAt: new Date(),
      currentStage: { isTerminal: false },
    });
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        RECRUITER_ACTOR,
        {
          startsAt: STARTS_AT.toISOString(),
          endsAt: ENDS_AT.toISOString(),
          timezone: 'UTC',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    jest.mocked(repository.findApplicationForCompany).mockResolvedValue({
      id: 101n,
      publicId: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: true },
    });
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        RECRUITER_ACTOR,
        {
          startsAt: STARTS_AT.toISOString(),
          endsAt: ENDS_AT.toISOString(),
          timezone: 'UTC',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('concurrent closure between lookup and lock', () => {
    const schedule = {
      startsAt: STARTS_AT.toISOString(),
      endsAt: ENDS_AT.toISOString(),
      timezone: 'UTC',
    };
    const open = {
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: false },
    };
    const withdrawn = { ...open, withdrawnAt: new Date() };

    it('rejects create when the application closes after the first read', async () => {
      const { service, repository } = createMocks();
      jest
        .mocked(repository.findApplicationForCompany)
        .mockResolvedValueOnce(open)
        .mockResolvedValueOnce(withdrawn);
      await expect(
        service.create('company-1', 'application-1', RECRUITER_ACTOR, schedule),
      ).rejects.toThrow(
        'Interview cannot be scheduled for a closed application',
      );
      expect(repository.lockApplicationById).toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
      expect(repository.createEvent).not.toHaveBeenCalled();
    });

    it('rejects reschedule when the application closes after the first read', async () => {
      const { service, repository } = createMocks();
      jest
        .mocked(repository.findApplicationForCompany)
        .mockResolvedValueOnce(open)
        .mockResolvedValueOnce({ ...open, currentStage: { isTerminal: true } });
      await expect(
        service.reschedule(
          'company-1',
          'application-1',
          'interview-1',
          RECRUITER_ACTOR,
          schedule,
        ),
      ).rejects.toThrow(
        'Interview cannot be rescheduled for a closed application',
      );
      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(repository.createEvent).not.toHaveBeenCalled();
    });

    it('rejects reschedule and cancel when the interview is cancelled after the first read', async () => {
      const { service, repository } = createMocks();
      jest
        .mocked(repository.findForCompany)
        .mockResolvedValueOnce(interview() as never)
        .mockResolvedValueOnce(interview({ status: 'CANCELLED' }) as never);
      await expect(
        service.reschedule(
          'company-1',
          'application-1',
          'interview-1',
          RECRUITER_ACTOR,
          schedule,
        ),
      ).rejects.toThrow('Cancelled interview cannot be rescheduled');
      jest
        .mocked(repository.findForCompany)
        .mockResolvedValueOnce(interview() as never)
        .mockResolvedValueOnce(interview({ status: 'CANCELLED' }) as never);
      await expect(
        service.cancel(
          'company-1',
          'application-1',
          'interview-1',
          RECRUITER_ACTOR,
          {},
        ),
      ).rejects.toThrow('Interview is already cancelled');
      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(repository.cancel).not.toHaveBeenCalled();
      expect(repository.createEvent).not.toHaveBeenCalled();
    });

    it('rejects candidate confirmation when the application is withdrawn after the first read', async () => {
      const { service, repository } = createMocks();
      const futureDate = new Date(Date.now() + 86_400_000);
      const base = interview({ endsAt: futureDate, scheduleRevision: 1 });
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValueOnce({ ...base, application: open })
        .mockResolvedValueOnce({ ...base, application: withdrawn });
      await expect(
        service.confirmCandidate(
          'application-1',
          'interview-1',
          CANDIDATE_USER_ID,
          {
            scheduleRevision: 1,
          },
        ),
      ).rejects.toThrow('Interview belongs to a closed application');
      expect(repository.confirmCandidate).not.toHaveBeenCalled();
      expect(repository.createEvent).not.toHaveBeenCalled();
    });
  });

  it('records cancellation reason in recruiter-only event history', async () => {
    const { service, repository } = createMocks();
    await service.cancel(
      'company-1',
      'application-1',
      'interview-1',
      RECRUITER_ACTOR,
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

  it('hints the application only after a cancellation commits', async () => {
    const { service, realtime } = createMocks();
    await service.cancel(
      'company-1',
      'application-1',
      'interview-1',
      RECRUITER_ACTOR,
      {
        reason: 'Scheduling conflict',
      },
    );
    expect(realtime.applicationChanged.mock.calls).toEqual([
      ['application-1', 'interviews'],
      ['application-1', 'activity'],
      ['application-1', 'applications'],
    ]);
  });

  it('does not hint a rejected reschedule', async () => {
    const { service, repository, realtime } = createMocks();
    jest
      .mocked(repository.findForCompany)
      .mockResolvedValue(interview({ status: 'CANCELLED' }) as never);
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        RECRUITER_ACTOR,
        {
          startsAt: STARTS_AT.toISOString(),
          endsAt: ENDS_AT.toISOString(),
          timezone: 'UTC',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(realtime.applicationChanged).not.toHaveBeenCalled();
  });
  it.each([null, { role: 'REVIEWER' }])(
    'uses system-admin access without deriving permission or identity from membership %p',
    async (membership) => {
      const { service, companyAccessService, repository } = createMocks();
      jest.mocked(companyAccessService.requireCompanyAccess).mockResolvedValue({
        company: { id: COMPANY_INTERNAL_ID },
        membership,
        scope: 'SYSTEM_ADMIN',
      } as never);
      const schedule = {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      };

      await service.listForRecruiter('company-1', 'application-1', ADMIN_ACTOR);
      await service.listActivityForRecruiter(
        'company-1',
        'application-1',
        ADMIN_ACTOR,
      );
      await service.create('company-1', 'application-1', ADMIN_ACTOR, schedule);
      await service.reschedule(
        'company-1',
        'application-1',
        'interview-1',
        ADMIN_ACTOR,
        schedule,
      );
      await service.cancel(
        'company-1',
        'application-1',
        'interview-1',
        ADMIN_ACTOR,
        { reason: 'Admin cancellation' },
      );

      expect(companyAccessService.requireCompanyAccess).toHaveBeenNthCalledWith(
        1,
        ADMIN_ACTOR,
        'company-1',
        ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
      );
      expect(companyAccessService.requireCompanyAccess).toHaveBeenNthCalledWith(
        2,
        ADMIN_ACTOR,
        'company-1',
        ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
      );
      for (const call of [3, 4, 5]) {
        expect(
          companyAccessService.requireCompanyAccess,
        ).toHaveBeenNthCalledWith(
          call,
          ADMIN_ACTOR,
          'company-1',
          ['OWNER', 'ADMIN', 'RECRUITER'],
          expect.anything(),
        );
      }
      expect(repository.findApplicationForCompany).toHaveBeenCalledWith(
        'application-1',
        COMPANY_INTERNAL_ID,
      );
      expect(repository.findForCompany).toHaveBeenCalledWith(
        'interview-1',
        APPLICATION_INTERNAL_ID,
        COMPANY_INTERNAL_ID,
        expect.anything(),
      );
      expect(repository.create).toHaveBeenCalledWith(
        APPLICATION_INTERNAL_ID,
        ADMIN_ACTOR.id,
        STARTS_AT,
        ENDS_AT,
        'UTC',
        expect.anything(),
      );
      expect(repository.lockInterviewer).toHaveBeenCalledWith(
        ADMIN_ACTOR.id,
        expect.anything(),
      );
      // Rescheduling keeps the assigned interviewer, not the acting Admin.
      expect(repository.findOverlap).toHaveBeenCalledWith(
        RECRUITER_USER_ID,
        STARTS_AT,
        ENDS_AT,
        INTERVIEW_INTERNAL_ID,
        expect.anything(),
      );
      for (const eventType of ['SCHEDULED', 'RESCHEDULED', 'CANCELLED']) {
        expect(repository.createEvent).toHaveBeenCalledWith(
          expect.objectContaining({ actorUserId: ADMIN_ACTOR.id, eventType }),
          expect.anything(),
        );
      }
    },
  );

  it('rejects denied company access before recruiter child lookups', async () => {
    const { service, companyAccessService, repository } = createMocks();
    jest
      .mocked(companyAccessService.requireCompanyAccess)
      .mockRejectedValue(new Error('Insufficient company permission'));
    await expect(
      service.create('company-1', 'application-1', RECRUITER_ACTOR, {
        startsAt: STARTS_AT.toISOString(),
        endsAt: ENDS_AT.toISOString(),
        timezone: 'UTC',
      }),
    ).rejects.toThrow('Insufficient company permission');
    expect(repository.findApplicationForCompany).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('keeps wrong-company application and interview checks for system Admins', async () => {
    const { service, companyAccessService, repository } = createMocks();
    jest.mocked(companyAccessService.requireCompanyAccess).mockResolvedValue({
      company: { id: COMPANY_INTERNAL_ID },
      membership: null,
      scope: 'SYSTEM_ADMIN',
    } as never);
    jest.mocked(repository.findApplicationForCompany).mockResolvedValue(null);
    const schedule = {
      startsAt: STARTS_AT.toISOString(),
      endsAt: ENDS_AT.toISOString(),
      timezone: 'UTC',
    };
    await expect(
      service.listForRecruiter('company-1', 'other-application', ADMIN_ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.listActivityForRecruiter(
        'company-1',
        'other-application',
        ADMIN_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.create('company-1', 'other-application', ADMIN_ACTOR, schedule),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.reschedule(
        'company-1',
        'other-application',
        'interview-1',
        ADMIN_ACTOR,
        schedule,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.cancel(
        'company-1',
        'other-application',
        'interview-1',
        ADMIN_ACTOR,
        {},
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.findForCompany).not.toHaveBeenCalled();

    jest.mocked(repository.findApplicationForCompany).mockResolvedValue({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: false },
    });
    jest.mocked(repository.findForCompany).mockResolvedValue(null);
    await expect(
      service.reschedule(
        'company-1',
        'application-1',
        'other-interview',
        ADMIN_ACTOR,
        schedule,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.cancel(
        'company-1',
        'application-1',
        'other-interview',
        ADMIN_ACTOR,
        {},
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.reschedule).not.toHaveBeenCalled();
    expect(repository.cancel).not.toHaveBeenCalled();
  });

  it('keeps closed-application and overlap rules for system Admins', async () => {
    const { service, companyAccessService, repository } = createMocks();
    jest.mocked(companyAccessService.requireCompanyAccess).mockResolvedValue({
      company: { id: COMPANY_INTERNAL_ID },
      membership: null,
      scope: 'SYSTEM_ADMIN',
    } as never);
    const schedule = {
      startsAt: STARTS_AT.toISOString(),
      endsAt: ENDS_AT.toISOString(),
      timezone: 'UTC',
    };
    jest.mocked(repository.findApplicationForCompany).mockResolvedValue({
      id: APPLICATION_INTERNAL_ID,
      publicId: 'application-1',
      withdrawnAt: null,
      currentStage: { isTerminal: true },
    });
    await expect(
      service.create('company-1', 'application-1', ADMIN_ACTOR, schedule),
    ).rejects.toBeInstanceOf(ConflictException);
    jest.mocked(repository.findOverlap).mockResolvedValueOnce({ id: 999n });
    await expect(
      service.create('company-1', 'application-1', ADMIN_ACTOR, schedule),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  describe('candidate confirmation', () => {
    it('confirms interview when schedule revision matches and records event', async () => {
      const { service, repository } = createMocks();
      const futureDate = new Date(Date.now() + 86_400_000);
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValue({
          ...interview({ endsAt: futureDate, scheduleRevision: 2 }),
          application: {
            id: APPLICATION_INTERNAL_ID,
            publicId: 'application-1',
            withdrawnAt: null,
            currentStage: { isTerminal: false },
          },
        });
      const result = await service.confirmCandidate(
        'application-1',
        'interview-1',
        CANDIDATE_USER_ID,
        { scheduleRevision: 2 },
      );
      expect(repository.lockApplicationById).toHaveBeenCalledWith(
        APPLICATION_INTERNAL_ID,
        expect.anything(),
      );
      expect(repository.lockInterviewById).toHaveBeenCalledWith(
        INTERVIEW_INTERNAL_ID,
        expect.anything(),
      );
      expect(repository.confirmCandidate).toHaveBeenCalledWith(
        INTERVIEW_INTERNAL_ID,
        2,
        expect.any(Date),
        expect.anything(),
      );
      expect(repository.createEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'CONFIRMED',
          scheduleRevision: 2,
          actorUserId: CANDIDATE_USER_ID,
        }),
        expect.anything(),
      );
      expect(result).toBeDefined();
    });

    it('returns existing record idempotently if already confirmed for the same revision', async () => {
      const { service, repository } = createMocks();
      const futureDate = new Date(Date.now() + 86_400_000);
      const alreadyConfirmed = interview({
        endsAt: futureDate,
        scheduleRevision: 1,
        candidateConfirmedRevision: 1,
        candidateConfirmedAt: new Date(),
      });
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValue({
          ...alreadyConfirmed,
          application: {
            id: APPLICATION_INTERNAL_ID,
            publicId: 'application-1',
            withdrawnAt: null,
            currentStage: { isTerminal: false },
          },
        });
      const result = await service.confirmCandidate(
        'application-1',
        'interview-1',
        CANDIDATE_USER_ID,
        { scheduleRevision: 1 },
      );
      expect(repository.confirmCandidate).not.toHaveBeenCalled();
      expect(repository.createEvent).not.toHaveBeenCalled();
      expect(result.candidateConfirmedRevision).toBe(1);
    });

    it('hints a first confirmation but stays silent for an idempotent repeat', async () => {
      const { service, repository, realtime } = createMocks();
      const futureDate = new Date(Date.now() + 86_400_000);
      const base = {
        application: {
          id: APPLICATION_INTERNAL_ID,
          publicId: 'application-1',
          withdrawnAt: null,
          currentStage: { isTerminal: false },
        },
      };
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValue({
          ...interview({ endsAt: futureDate, scheduleRevision: 2 }),
          ...base,
        });
      await service.confirmCandidate(
        'application-1',
        'interview-1',
        CANDIDATE_USER_ID,
        { scheduleRevision: 2 },
      );
      expect(realtime.applicationChanged).toHaveBeenCalledTimes(3);

      realtime.applicationChanged.mockClear();
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValue({
          ...interview({
            endsAt: futureDate,
            scheduleRevision: 2,
            candidateConfirmedRevision: 2,
            candidateConfirmedAt: new Date(),
          }),
          ...base,
        });
      await service.confirmCandidate(
        'application-1',
        'interview-1',
        CANDIDATE_USER_ID,
        { scheduleRevision: 2 },
      );
      expect(realtime.applicationChanged).not.toHaveBeenCalled();
    });

    it('rejects confirmation with 409 if schedule revision has changed', async () => {
      const { service, repository } = createMocks();
      const futureDate = new Date(Date.now() + 86_400_000);
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValue({
          ...interview({ endsAt: futureDate, scheduleRevision: 3 }),
          application: {
            id: APPLICATION_INTERNAL_ID,
            publicId: 'application-1',
            withdrawnAt: null,
            currentStage: { isTerminal: false },
          },
        });
      await expect(
        service.confirmCandidate(
          'application-1',
          'interview-1',
          CANDIDATE_USER_ID,
          { scheduleRevision: 2 },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects confirmation with 404 if interview is not found for candidate', async () => {
      const { service, repository } = createMocks();
      jest
        .mocked(repository.findCandidateInterviewForConfirmation)
        .mockResolvedValueOnce(null);
      await expect(
        service.confirmCandidate(
          'application-1',
          'foreign-interview',
          CANDIDATE_USER_ID,
          { scheduleRevision: 1 },
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('calendar range', () => {
    const range = {
      from: '2026-09-14T00:00:00.000Z',
      to: '2026-09-21T00:00:00.000Z',
    };

    it('passes parsed range and internal company id to the repository', async () => {
      const { service, repository, companyAccessService } = createMocks();
      await expect(
        service.listCompanyCalendar('company-1', RECRUITER_ACTOR, range),
      ).resolves.toHaveLength(1);
      expect(companyAccessService.requireCompanyAccess).toHaveBeenCalledWith(
        RECRUITER_ACTOR,
        'company-1',
        ['OWNER', 'ADMIN', 'RECRUITER', 'REVIEWER'],
      );
      expect(repository.listForCompanyRange).toHaveBeenCalledWith(
        COMPANY_INTERNAL_ID,
        new Date(range.from),
        new Date(range.to),
      );
    });

    it('rejects ranges longer than 62 days or not increasing', async () => {
      const { service, repository } = createMocks();
      await expect(
        service.listCompanyCalendar('company-1', RECRUITER_ACTOR, {
          from: '2026-09-01T00:00:00.000Z',
          to: '2026-11-03T00:00:00.000Z',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.listCandidateCalendar(CANDIDATE_USER_ID, {
          from: range.to,
          to: range.from,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.listForCompanyRange).not.toHaveBeenCalled();
      expect(repository.listForCandidateRange).not.toHaveBeenCalled();
    });

    it('does not query when company access is denied', async () => {
      const { service, repository, companyAccessService } = createMocks();
      jest
        .mocked(companyAccessService.requireCompanyAccess)
        .mockRejectedValueOnce(new NotFoundException('Company not found'));
      await expect(
        service.listCompanyCalendar('company-1', RECRUITER_ACTOR, range),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.listForCompanyRange).not.toHaveBeenCalled();
    });

    it('scopes the candidate calendar by user id', async () => {
      const { service, repository } = createMocks();
      await service.listCandidateCalendar(CANDIDATE_USER_ID, range);
      expect(repository.listForCandidateRange).toHaveBeenCalledWith(
        CANDIDATE_USER_ID,
        new Date(range.from),
        new Date(range.to),
      );
    });
  });
});
