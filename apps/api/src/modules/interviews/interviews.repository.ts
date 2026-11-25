import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export const interviewInclude = {
  application: { select: { publicId: true } },
  scheduledBy: { select: { publicId: true } },
  interviewer: { select: { publicId: true } },
  events: {
    include: { actor: { select: { publicId: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.InterviewInclude;

export type InterviewWithEvents = Prisma.InterviewGetPayload<{
  include: typeof interviewInclude;
}>;

export const interviewCalendarInclude = {
  application: {
    select: {
      publicId: true,
      jobVersion: { select: { title: true } },
      candidateProfile: { select: { fullName: true } },
    },
  },
  interviewer: { select: { publicId: true } },
} satisfies Prisma.InterviewInclude;

export type InterviewCalendarRecord = Prisma.InterviewGetPayload<{
  include: typeof interviewCalendarInclude;
}>;

export const INTERVIEW_CALENDAR_LIMIT = 500;

@Injectable()
export class InterviewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findApplicationForCompany(
    applicationId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId: applicationId, job: { companyId } },
      select: {
        id: true,
        publicId: true,
        withdrawnAt: true,
        currentStage: { select: { isTerminal: true } },
      },
    });
  }

  findCandidateApplication(
    applicationId: string,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { publicId: applicationId, candidateProfile: { userId } },
      select: { id: true, publicId: true },
    });
  }

  listByApplication(applicationId: bigint, db: DbClient = this.prisma) {
    return db.interview.findMany({
      where: { applicationId },
      include: interviewInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
  }

  listForCompanyRange(
    companyId: bigint,
    from: Date,
    to: Date,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findMany({
      where: {
        startsAt: { lt: to },
        endsAt: { gt: from },
        application: { job: { companyId } },
      },
      include: interviewCalendarInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: INTERVIEW_CALENDAR_LIMIT,
    });
  }

  listForCandidateRange(
    userId: bigint,
    from: Date,
    to: Date,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findMany({
      where: {
        startsAt: { lt: to },
        endsAt: { gt: from },
        application: { candidateProfile: { userId } },
      },
      include: interviewCalendarInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: INTERVIEW_CALENDAR_LIMIT,
    });
  }

  listRecruiterStageActivity(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.applicationStageHistory.findMany({
      where: { applicationId },
      include: {
        fromStage: true,
        toStage: true,
        changedBy: { select: { publicId: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  listCandidateStageActivity(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.applicationStageHistory.findMany({
      where: { applicationId },
      select: {
        publicId: true,
        createdAt: true,
        note: true,
        fromStage: { select: { publicId: true, code: true, name: true } },
        toStage: { select: { publicId: true, code: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  listRecruiterInterviewActivity(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interviewEvent.findMany({
      where: { interview: { applicationId } },
      select: {
        id: true,
        publicId: true,
        scheduleRevision: true,
        eventType: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        note: true,
        createdAt: true,
        interview: { select: { publicId: true, status: true } },
        actor: { select: { publicId: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  listCandidateInterviewActivity(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interviewEvent.findMany({
      where: { interview: { applicationId } },
      select: {
        id: true,
        publicId: true,
        scheduleRevision: true,
        eventType: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        createdAt: true,
        interview: { select: { publicId: true, status: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  findForCompany(
    interviewId: string,
    applicationId: bigint,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findFirst({
      where: {
        publicId: interviewId,
        applicationId,
        application: { job: { companyId } },
      },
      include: interviewInclude,
    });
  }

  findOverlap(
    interviewerUserId: bigint,
    startsAt: Date,
    endsAt: Date,
    excludeInterviewId?: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findFirst({
      where: {
        interviewerUserId,
        status: 'SCHEDULED',
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        ...(excludeInterviewId ? { id: { not: excludeInterviewId } } : {}),
      },
      select: { id: true },
    });
  }

  async lockInterviewer(userId: bigint, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`,
    );
    return rows.length > 0;
  }

  async lockApplicationById(
    applicationId: bigint,
    db: Prisma.TransactionClient,
  ) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM applications WHERE id = ${applicationId} FOR UPDATE`,
    );
    return rows.length > 0;
  }

  async lockInterviewById(interviewId: bigint, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM interviews WHERE id = ${interviewId} FOR UPDATE`,
    );
    return rows.length > 0;
  }

  findCandidateInterviewForConfirmation(
    applicationPublicId: string,
    interviewPublicId: string,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findFirst({
      where: {
        publicId: interviewPublicId,
        application: {
          publicId: applicationPublicId,
          candidateProfile: { userId },
        },
      },
      include: {
        ...interviewInclude,
        application: {
          select: {
            id: true,
            publicId: true,
            withdrawnAt: true,
            currentStage: { select: { isTerminal: true } },
          },
        },
      },
    });
  }

  confirmCandidate(
    interviewId: bigint,
    scheduleRevision: number,
    confirmedAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.interview.update({
      where: { id: interviewId },
      data: {
        candidateConfirmedRevision: scheduleRevision,
        candidateConfirmedAt: confirmedAt,
        updatedAt: confirmedAt,
      },
      include: interviewInclude,
    });
  }

  create(
    applicationId: bigint,
    userId: bigint,
    startsAt: Date,
    endsAt: Date,
    timezone: string,
    db: DbClient = this.prisma,
  ) {
    return db.interview.create({
      data: {
        applicationId,
        scheduledByUserId: userId,
        interviewerUserId: userId,
        startsAt,
        endsAt,
        timezone,
      },
    });
  }

  reschedule(
    interviewId: bigint,
    startsAt: Date,
    endsAt: Date,
    timezone: string,
    db: DbClient = this.prisma,
  ) {
    return db.interview.update({
      where: { id: interviewId },
      data: {
        startsAt,
        endsAt,
        timezone,
        scheduleRevision: { increment: 1 },
        candidateConfirmedRevision: null,
        candidateConfirmedAt: null,
        updatedAt: new Date(),
      },
    });
  }

  cancel(interviewId: bigint, cancelledAt: Date, db: DbClient = this.prisma) {
    return db.interview.update({
      where: { id: interviewId },
      data: {
        status: 'CANCELLED',
        cancelledAt,
        candidateConfirmedRevision: null,
        candidateConfirmedAt: null,
        updatedAt: cancelledAt,
      },
    });
  }

  createEvent(
    input: {
      interviewId: bigint;
      actorUserId: bigint;
      eventType: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED' | 'CONFIRMED';
      scheduleRevision?: number | null;
      startsAt?: Date;
      endsAt?: Date;
      timezone?: string;
      note?: string | null;
    },
    db: DbClient = this.prisma,
  ) {
    return db.interviewEvent.create({ data: input });
  }

  findByIdForCompany(
    interviewId: bigint,
    applicationId: bigint,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.interview.findFirst({
      where: {
        id: interviewId,
        applicationId,
        application: { job: { companyId } },
      },
      include: interviewInclude,
    });
  }
}
