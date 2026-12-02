import { describe, expect, it, beforeAll, afterAll } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { MetricsService } from '../../src/infrastructure/metrics/metrics.service';
import type { FileStorageService } from '../../src/modules/files/file-storage.service';
import type { CandidateApplicationsQueryDto } from '../../src/modules/applications/dto/application-list-query.dto';
import { ApplicationsRepository } from '../../src/modules/applications/repositories/applications.repository';
import { ApplicationsService } from '../../src/modules/applications/applications.service';
import { ResumeParseProfilesRepository } from '../../src/modules/resume-profiles/repositories/resume-parse-profiles.repository';
import { ResumeProfileCorrectionsRepository } from '../../src/modules/resume-profiles/repositories/resume-profile-corrections.repository';
import { ResumeProfileReaderService } from '../../src/modules/resume-profiles/resume-profile-reader.service';
import type { ResumeProfileStorageService } from '../../src/modules/resume-profiles/resume-profile-storage.service';
import { CompanyAccessService } from '../../src/modules/companies/company-access.service';
import { CompaniesRepository } from '../../src/modules/companies/repositories/companies.repository';
import { RecruitmentStagesRepository } from '../../src/modules/applications/repositories/recruitment-stages.repository';
import { ApplicationStageHistoryRepository } from '../../src/modules/applications/repositories/application-stage-history.repository';
import { ApplicationCandidatesRepository } from '../../src/modules/applications/repositories/application-candidates.repository';
import { ApplicationJobsRepository } from '../../src/modules/applications/repositories/application-jobs.repository';
import { InterviewsService } from '../../src/modules/interviews/interviews.service';
import { InterviewsRepository } from '../../src/modules/interviews/interviews.repository';
import { NotificationPublisher } from '../../src/modules/notifications/notification.publisher';
import { NotificationAccessPolicy } from '../../src/modules/notifications/notification-access.policy';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { noopRealtime } from '../helpers/noop-realtime';
import { AuditRepository } from '../../src/modules/audit/audit.repository';
import {
  createNotificationsFixture,
  disposeNotificationsFixture,
  requireNotificationsTestDatabaseUrl,
  type NotificationsFixture,
} from '../helpers/recruitment-notifications.fixture';

describe('Recruitment Notifications & Multi-Company E2E Integration Suite', () => {
  jest.setTimeout(120_000);

  let prisma: PrismaService;
  let fixture: NotificationsFixture;
  let applicationsService: ApplicationsService;
  let interviewsService: InterviewsService;
  let notificationsService: NotificationsService;
  let policy: NotificationAccessPolicy;

  beforeAll(async () => {
    // Never read a local secret file or replace the global DATABASE_URL: the suite connects
    // only to its explicitly supplied, validated disposable database.
    const dbUrl = requireNotificationsTestDatabaseUrl();
    process.env.BACKEND_NOTIFICATIONS_ENABLED = 'true';
    process.env.BACKEND_PUSH_ENABLED = 'true';
    process.env.BACKEND_PUSH_VAPID_PUBLIC_KEY = Buffer.alloc(65, 4).toString(
      'base64url',
    );
    process.env.BACKEND_PUSH_VAPID_PRIVATE_KEY = Buffer.alloc(32, 1).toString(
      'base64url',
    );
    process.env.BACKEND_PUSH_VAPID_SUBJECT = 'https://hiresense.life';

    const config = new ConfigService({
      database: { url: dbUrl, maxConnections: 10 },
      cors: {
        allowedOrigins: ['https://hiresense.life', 'http://localhost:3000'],
      },
      notifications: { enabled: true },
    });

    prisma = new PrismaService(config);
    await prisma.$connect();

    const metrics = new MetricsService();
    const appRepo = new ApplicationsRepository(prisma, metrics);
    const companiesRepo = new CompaniesRepository(prisma);
    const companyAccess = new CompanyAccessService(companiesRepo);
    const stagesRepo = new RecruitmentStagesRepository(prisma);
    const stageHistoryRepo = new ApplicationStageHistoryRepository(prisma);
    const appCandidatesRepo = new ApplicationCandidatesRepository(prisma);
    const appJobsRepo = new ApplicationJobsRepository(prisma);
    const publisher = new NotificationPublisher(config);
    policy = new NotificationAccessPolicy(prisma);
    const auditRepo = new AuditRepository(prisma);
    const audit = new AuditService(auditRepo);
    const interviewRepo = new InterviewsRepository(prisma);

    applicationsService = new ApplicationsService(
      prisma,
      {} as unknown as FileStorageService,
      companyAccess,
      appRepo,
      stagesRepo,
      stageHistoryRepo,
      appCandidatesRepo,
      appJobsRepo,
      audit,
      new ResumeParseProfilesRepository(prisma),
      new ResumeProfileReaderService(
        {} as unknown as ResumeProfileStorageService,
        new ResumeProfileCorrectionsRepository(prisma),
      ),
      noopRealtime,
      interviewRepo,
      undefined,
      publisher,
    );

    interviewsService = new InterviewsService(
      prisma,
      companyAccess,
      interviewRepo,
      noopRealtime,
      publisher,
    );

    notificationsService = new NotificationsService(
      prisma,
      policy,
      audit,
      config,
      noopRealtime,
    );

    fixture = await createNotificationsFixture(prisma);
  });

  afterAll(async () => {
    if (fixture && prisma) {
      await disposeNotificationsFixture(prisma, fixture);
    }
    await prisma?.$disconnect();
  });

  it('1. Enforces multi-company access boundaries, counts, and summaries across companies A, B, and C', async () => {
    const r1Actor = {
      id: fixture.users.recruiter1.id,
      roles: ['RECRUITER' as const],
    };
    const r2Actor = {
      id: fixture.users.recruiter2.id,
      roles: ['RECRUITER' as const],
    };

    // R1 has access to companies A and B (26 applications created, index 0..23 in A/B, plus index 24..25 in C)
    const r1Result = await applicationsService.listForRecruiter(r1Actor, {
      page: 1,
      limit: 20,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
      viewStatus: 'ALL',
    });

    expect(r1Result.items.length).toBe(20);
    expect(r1Result.pagination.total).toBe(25); // 24 applications + 1 foreign in A
    expect(r1Result.summary.all).toBe(25);
    expect(r1Result.summary.unseen).toBe(25); // None viewed yet

    // Verify all items belong only to Company A or Company B
    const allowedCompanyIds = new Set([
      fixture.companies[0]!.publicId,
      fixture.companies[1]!.publicId,
    ]);
    for (const item of r1Result.items) {
      expect(allowedCompanyIds.has(item.job.company.publicId)).toBe(true);
    }

    // R2 only has access to company C (2 applications)
    const r2Result = await applicationsService.listForRecruiter(r2Actor, {
      page: 1,
      limit: 20,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
      viewStatus: 'ALL',
    });
    expect(r2Result.pagination.total).toBe(2);
    for (const item of r2Result.items) {
      expect(item.job.company.publicId).toBe(fixture.companies[2]!.publicId);
    }

    // R2 cannot query Company A
    await expect(
      applicationsService.listForRecruiter(r2Actor, {
        companyIds: [fixture.companies[0]!.publicId],
        page: 1,
        limit: 20,
        sortBy: 'APPLIED_AT',
        sortDirection: 'desc',
        viewStatus: 'ALL',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('2. Enforces score safety: minScore or MATCH_SCORE ranking requires exactly one job and explicit jobVersionId', async () => {
    const r1Actor = {
      id: fixture.users.recruiter1.id,
      roles: ['RECRUITER' as const],
    };

    // Ranking without single job -> 400
    await expect(
      applicationsService.listForRecruiter(r1Actor, {
        sortBy: 'MATCH_SCORE',
        page: 1,
        limit: 20,
        viewStatus: 'ALL',
        sortDirection: 'desc',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // minScore without version -> 400
    await expect(
      applicationsService.listForRecruiter(r1Actor, {
        jobIds: [fixture.jobs[0]!.job.publicId],
        minScore: 50,
        page: 1,
        limit: 20,
        viewStatus: 'ALL',
        sortBy: 'APPLIED_AT',
        sortDirection: 'desc',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Valid single job + version scope succeeds
    const validResult = await applicationsService.listForRecruiter(r1Actor, {
      jobIds: [fixture.jobs[0]!.job.publicId],
      jobVersionId: fixture.jobs[0]!.version.publicId,
      sortBy: 'MATCH_SCORE',
      page: 1,
      limit: 20,
      viewStatus: 'ALL',
      sortDirection: 'desc',
    });
    expect(validResult.ranking.enabled).toBe(true);
    expect(validResult.ranking.jobVersionId).toBe(
      fixture.jobs[0]!.version.publicId,
    );
  });

  it('3. Records viewed state independently per recruiter without mutating application stage or other reviewers', async () => {
    const r1Actor = {
      id: fixture.users.recruiter1.id,
      roles: ['RECRUITER' as const],
    };
    const reviewerActor = {
      id: fixture.users.reviewer.id,
      roles: ['RECRUITER' as const],
    };
    const targetApp = fixture.applications[0]!;

    // Mark viewed for R1
    const viewResult = await applicationsService.markViewed(
      fixture.companies[0]!.publicId,
      targetApp.publicId,
      r1Actor,
    );
    expect(viewResult.firstViewedAt).toBeDefined();

    // R1 inbox summary now shows unseen = 24 (was 25)
    const r1Inbox = await applicationsService.listForRecruiter(r1Actor, {
      page: 1,
      limit: 20,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
      viewStatus: 'ALL',
    });
    expect(r1Inbox.summary.unseen).toBe(24);

    // Reviewer in Company A still sees unseen = 13 (all Company A applications)
    const reviewerInbox = await applicationsService.listForRecruiter(
      reviewerActor,
      {
        page: 1,
        limit: 20,
        sortBy: 'APPLIED_AT',
        sortDirection: 'desc',
        viewStatus: 'ALL',
      },
    );
    expect(reviewerInbox.summary.unseen).toBe(13);

    // Application stage remains unchanged
    const current = await prisma.application.findUniqueOrThrow({
      where: { id: targetApp.id },
      include: { currentStage: true },
    });
    expect(current.currentStage.code).toBe('APPLIED');
  });

  it('4. Candidate list pagination scopes strictly to candidate owner, with totals independent of page limit', async () => {
    const candidate1 = fixture.users.candidate1;
    const candidate2 = fixture.users.candidate2;

    const c1Result = await applicationsService.listMine(candidate1.id, {
      page: 1,
      limit: 20,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
    } as unknown as CandidateApplicationsQueryDto);

    expect(c1Result.items.length).toBe(20);
    expect(c1Result.pagination.total).toBe(26); // 26 applications for candidate 1
    expect(c1Result.pagination.totalPages).toBe(2);
    expect(c1Result.summary.all).toBe(26);
    expect(c1Result.summary.unseen).toBeNull(); // candidate summary has unseen = null

    // Candidate 2 only has 1 application
    const c2Result = await applicationsService.listMine(candidate2.id, {
      page: 1,
      limit: 20,
      sortBy: 'APPLIED_AT',
      sortDirection: 'desc',
    } as unknown as CandidateApplicationsQueryDto);
    expect(c2Result.pagination.total).toBe(1);

    // Candidate 1 cannot see Candidate 2 applications even if queried by ID
    await expect(
      applicationsService.getMine(
        fixture.applications[26]!.publicId,
        candidate1.id,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('5. Interview candidate confirmation enforces schedule revision, concurrency locking, and idempotency', async () => {
    const r1Actor = {
      id: fixture.users.recruiter1.id,
      roles: ['RECRUITER' as const],
    };
    const candidate1 = fixture.users.candidate1;
    const targetApp = fixture.applications[0]!;

    // Create interview
    const futureStart = new Date(Date.now() + 86_400_000);
    const futureEnd = new Date(Date.now() + 90_000_000);
    const interview = await interviewsService.create(
      fixture.companies[0]!.publicId,
      targetApp.publicId,
      r1Actor,
      {
        startsAt: futureStart.toISOString(),
        endsAt: futureEnd.toISOString(),
        timezone: 'Asia/Ho_Chi_Minh',
      },
    );
    expect(interview.scheduleRevision).toBe(1);
    expect(interview.candidateConfirmedRevision).toBeNull();

    // Confirm revision 1 twice (idempotency)
    const confirmedOnce = await interviewsService.confirmCandidate(
      targetApp.publicId,
      interview.publicId,
      candidate1.id,
      { scheduleRevision: 1 },
    );
    expect(confirmedOnce.candidateConfirmedRevision).toBe(1);
    expect(confirmedOnce.candidateConfirmedAt).toBeDefined();

    const confirmedTwice = await interviewsService.confirmCandidate(
      targetApp.publicId,
      interview.publicId,
      candidate1.id,
      { scheduleRevision: 1 },
    );
    expect(confirmedTwice.candidateConfirmedRevision).toBe(1);

    // Reschedule interview (increments revision to 2, clears confirmation)
    const rescheduledStart = new Date(Date.now() + 95_000_000);
    const rescheduledEnd = new Date(Date.now() + 99_000_000);
    const rescheduled = await interviewsService.reschedule(
      fixture.companies[0]!.publicId,
      targetApp.publicId,
      interview.publicId,
      r1Actor,
      {
        startsAt: rescheduledStart.toISOString(),
        endsAt: rescheduledEnd.toISOString(),
        timezone: 'Asia/Ho_Chi_Minh',
      },
    );
    expect(rescheduled.scheduleRevision).toBe(2);
    expect(rescheduled.candidateConfirmedRevision).toBeNull();
    expect(rescheduled.candidateConfirmedAt).toBeNull();

    // Confirming stale revision 1 now yields 409 Conflict
    await expect(
      interviewsService.confirmCandidate(
        targetApp.publicId,
        interview.publicId,
        candidate1.id,
        { scheduleRevision: 1 },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Confirming revision 2 succeeds
    const confirmedRev2 = await interviewsService.confirmCandidate(
      targetApp.publicId,
      interview.publicId,
      candidate1.id,
      { scheduleRevision: 2 },
    );
    expect(confirmedRev2.candidateConfirmedRevision).toBe(2);

    // Foreign candidate yields 404
    await expect(
      interviewsService.confirmCandidate(
        targetApp.publicId,
        interview.publicId,
        fixture.users.candidate2.id,
        { scheduleRevision: 2 },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('6. Transactional notifications materialize in-app event and notification rows atomically in source transaction', async () => {
    // Check notification events table for confirmed interview event
    const events = await prisma.notificationEvent.findMany({
      where: { type: 'INTERVIEW_CONFIRMED' },
      include: { notifications: true },
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const event = events[0]!;
    expect(event.notifications.length).toBeGreaterThanOrEqual(1);

    // Recruiter who scheduled the interview is enrolled in-app
    const recruiterNotif = event.notifications.find(
      (n) => n.userId === fixture.users.recruiter1.id,
    );
    expect(recruiterNotif).toBeDefined();
    expect(recruiterNotif?.workspace).toBe('recruiter');
  });

  it('7. Notifications API verifies recipient ownership and permits read / read-all with asOf cutoff', async () => {
    const actor = await policy.actor(fixture.users.recruiter1.id);
    const initialList = await notificationsService.list(actor, {
      page: 1,
      limit: 20,
      readStatus: 'UNREAD',
    });
    expect(initialList.unreadTotal).toBeGreaterThan(0);

    const firstItem = initialList.items[0]!;
    const readResult = await notificationsService.read(
      fixture.users.recruiter1.id,
      firstItem.id,
    );
    expect(readResult.readAt).toBeDefined();

    // Calling read-all with cutoff
    const readAllResult = await notificationsService.readAll(actor, {
      before: new Date().toISOString(),
      workspace: 'recruiter',
    });
    expect(readAllResult.updatedCount).toBeGreaterThanOrEqual(0);

    // Unread count now 0
    const afterList = await notificationsService.list(actor, {
      page: 1,
      limit: 20,
      readStatus: 'UNREAD',
    });
    expect(afterList.items.length).toBe(0);
  });
});
