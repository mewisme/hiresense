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
    });
  }

  listCandidateStageActivity(
    applicationId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.applicationStageHistory.findMany({
      where: { applicationId },
      select: {
        id: true,
        createdAt: true,
        fromStage: { select: { publicId: true, code: true, name: true } },
        toStage: { select: { publicId: true, code: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
        eventType: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        createdAt: true,
        interview: { select: { publicId: true, status: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
      data: { startsAt, endsAt, timezone, updatedAt: new Date() },
    });
  }

  cancel(interviewId: bigint, cancelledAt: Date, db: DbClient = this.prisma) {
    return db.interview.update({
      where: { id: interviewId },
      data: { status: 'CANCELLED', cancelledAt, updatedAt: cancelledAt },
    });
  }

  createEvent(
    input: {
      interviewId: bigint;
      actorUserId: bigint;
      eventType: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED';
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
