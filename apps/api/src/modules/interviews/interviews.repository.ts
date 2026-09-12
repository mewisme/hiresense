import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

const interviewInclude = {
  events: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.InterviewInclude;

@Injectable()
export class InterviewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findApplicationForCompany(
    applicationId: string,
    companyId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { id: applicationId, job: { companyId } },
      select: {
        id: true,
        withdrawnAt: true,
        currentStage: { select: { isTerminal: true } },
      },
    });
  }

  findCandidateApplication(
    applicationId: string,
    userId: string,
    db: DbClient = this.prisma,
  ) {
    return db.application.findFirst({
      where: { id: applicationId, candidateProfile: { userId } },
      select: { id: true },
    });
  }

  listByApplication(applicationId: string, db: DbClient = this.prisma) {
    return db.interview.findMany({
      where: { applicationId },
      include: interviewInclude,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
  }

  listRecruiterStageActivity(
    applicationId: string,
    db: DbClient = this.prisma,
  ) {
    return db.applicationStageHistory.findMany({
      where: { applicationId },
      include: {
        fromStage: true,
        toStage: true,
        changedBy: { select: { id: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  listCandidateStageActivity(
    applicationId: string,
    db: DbClient = this.prisma,
  ) {
    return db.applicationStageHistory.findMany({
      where: { applicationId },
      select: {
        id: true,
        createdAt: true,
        fromStage: { select: { id: true, code: true, name: true } },
        toStage: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  listRecruiterInterviewActivity(
    applicationId: string,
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
        interview: { select: { id: true, status: true } },
        actor: { select: { id: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  listCandidateInterviewActivity(
    applicationId: string,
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
        interview: { select: { id: true, status: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findForCompany(
    interviewId: string,
    applicationId: string,
    companyId: string,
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

  findOverlap(
    interviewerUserId: string,
    startsAt: Date,
    endsAt: Date,
    excludeInterviewId?: string,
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

  async lockInterviewer(userId: string, db: Prisma.TransactionClient) {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM users WHERE id = CAST(${userId} AS uuid) FOR UPDATE`,
    );
    return rows.length > 0;
  }

  create(
    applicationId: string,
    userId: string,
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
    interviewId: string,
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

  cancel(interviewId: string, cancelledAt: Date, db: DbClient = this.prisma) {
    return db.interview.update({
      where: { id: interviewId },
      data: { status: 'CANCELLED', cancelledAt, updatedAt: cancelledAt },
    });
  }

  createEvent(
    input: {
      interviewId: string;
      actorUserId: string;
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
}
