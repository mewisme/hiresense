import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  NotificationEventType,
  NotificationItem,
  NotificationWorkspace,
} from '@hiresense/types';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from '../applications/policies/application-access.policy';
import { buildCompanyReadWhere } from '../companies/company-access.policy';
import {
  getAccessibleWorkspaces,
  parseAppRoles,
} from '../auth/utils/role.util';
import type { CompanyActor } from '../companies/company-access.service';

export type NotificationDb = PrismaService | Prisma.TransactionClient;
export const notificationInclude = {
  event: {
    include: {
      company: { select: { publicId: true, name: true } },
      job: {
        select: {
          publicId: true,
          versions: {
            select: { title: true },
            orderBy: { versionNo: 'desc' },
            take: 1,
          },
        },
      },
      application: {
        select: {
          publicId: true,
          withdrawnAt: true,
          currentStage: { select: { isTerminal: true } },
          jobVersion: { select: { title: true } },
        },
      },
      interview: {
        select: {
          publicId: true,
          scheduleRevision: true,
          status: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
        },
      },
      roleRequest: { select: { publicId: true, status: true } },
    },
  },
} satisfies Prisma.NotificationInclude;
export type VisibleNotification = Prisma.NotificationGetPayload<{
  include: typeof notificationInclude;
}>;
export interface NotificationActor extends CompanyActor {
  workspaces: NotificationWorkspace[];
}

@Injectable()
export class NotificationAccessPolicy {
  constructor(private readonly prisma: PrismaService) {}

  async actor(
    userId: bigint,
    db: NotificationDb = this.prisma,
  ): Promise<NotificationActor> {
    const user = await db.user.findFirst({
      where: { id: userId, status: 'ACTIVE', deletedAt: null },
      include: { userRoles: { include: { role: true } } },
    });
    if (!user) throw new NotFoundException('Account not found');
    const roles = parseAppRoles(user.userRoles.map((entry) => entry.role.code));
    return { id: user.id, roles, workspaces: getAccessibleWorkspaces(roles) };
  }

  /** Shared by HTTP and delivery; recipient ownership never yields to global admin. */
  visibleWhere(actor: NotificationActor): Prisma.NotificationWhereInput {
    const company = buildCompanyReadWhere(
      actor,
      APPLICATION_VIEW_MEMBERSHIP_ROLES,
    );
    return {
      userId: actor.id,
      user: { status: 'ACTIVE', deletedAt: null },
      workspace: { in: actor.workspaces },
      OR: [
        {
          workspace: 'candidate',
          event: {
            type: {
              in: [
                'APPLICATION_SUBMITTED',
                'APPLICATION_WITHDRAWN',
                'APPLICATION_STAGE_CHANGED',
                'INTERVIEW_CREATED',
                'INTERVIEW_RESCHEDULED',
                'INTERVIEW_CANCELLED',
              ],
            },
            application: { candidateProfile: { userId: actor.id } },
          },
        },
        {
          workspace: 'recruiter',
          event: {
            type: {
              in: [
                'APPLICATION_SUBMITTED',
                'APPLICATION_WITHDRAWN',
                'INTERVIEW_CREATED',
                'INTERVIEW_RESCHEDULED',
                'INTERVIEW_CANCELLED',
                'INTERVIEW_CONFIRMED',
              ],
            },
            application: { job: { company } },
          },
        },
        { workspace: 'admin', event: { type: 'PROCESSING_FAILED' } },
        {
          workspace: 'admin',
          event: {
            type: 'RECRUITER_ACCESS_REQUESTED',
            roleRequest: { isNot: null },
          },
        },
        {
          workspace: 'candidate',
          event: {
            type: 'RECRUITER_ACCESS_DECIDED',
            roleRequest: { userId: actor.id },
          },
        },
        // Only publisher-enrolled affected recipients can own this immutable account notice.
        { workspace: 'candidate', event: { type: 'COMPANY_OWNER_CHANGED' } },
      ],
    };
  }

  async findVisible(
    userId: bigint,
    notificationId: string,
    db: NotificationDb = this.prisma,
  ) {
    const actor = await this.actor(userId, db);
    const row = await db.notification.findFirst({
      where: { AND: [this.visibleWhere(actor), { publicId: notificationId }] },
      include: notificationInclude,
    });
    if (!row) throw new NotFoundException('Notification not found');
    return { actor, row };
  }

  async canReadCompany(
    actor: NotificationActor,
    companyId: bigint,
    db: NotificationDb = this.prisma,
  ) {
    return !!(await db.company.findFirst({
      where: {
        AND: [
          buildCompanyReadWhere(actor, APPLICATION_VIEW_MEMBERSHIP_ROLES),
          { id: companyId },
        ],
      },
      select: { id: true },
    }));
  }

  async project(
    row: VisibleNotification,
    actor: NotificationActor,
    db: NotificationDb = this.prisma,
  ): Promise<NotificationItem> {
    const event = row.event;
    const payload = event.payload as Record<string, unknown>;
    const account =
      event.type === 'COMPANY_OWNER_CHANGED' ||
      event.type === 'RECRUITER_ACCESS_DECIDED';
    const revealCompany =
      !account ||
      (event.companyId !== null &&
        (await this.canReadCompany(actor, event.companyId, db)));
    const affected = Array.isArray(payload.affectedUsers)
      ? (
          payload.affectedUsers as Array<{ userId: string; isOwner: boolean }>
        ).find((entry) => entry.userId === actor.id.toString())
      : undefined;
    const params: NotificationItem['messageParams'] = {};
    if (typeof payload.stageCode === 'string')
      params.stageCode = payload.stageCode;
    if (typeof payload.scheduleRevision === 'number')
      params.scheduleRevision = payload.scheduleRevision;
    if (
      event.type === 'RECRUITER_ACCESS_DECIDED' &&
      typeof payload.status === 'string'
    )
      params.status = payload.status;
    if (affected) params.isOwner = affected.isOwner;
    return {
      id: row.publicId,
      workspace: row.workspace as NotificationWorkspace,
      type: event.type as NotificationEventType,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt?.toISOString() ?? null,
      company:
        revealCompany && event.company
          ? { id: event.company.publicId, name: event.company.name }
          : null,
      job:
        !account && event.job
          ? {
              id: event.job.publicId,
              title:
                event.application?.jobVersion.title ??
                event.job.versions[0]?.title ??
                '',
            }
          : null,
      messageKey: `notifications.events.${event.type}`,
      messageParams: params,
    };
  }

  async targetPath(
    row: VisibleNotification,
    actor: NotificationActor,
    db: NotificationDb = this.prisma,
  ): Promise<string> {
    const event = row.event;
    if (event.type === 'RECRUITER_ACCESS_REQUESTED' && event.roleRequest)
      return `/admin/recruiter-requests?requestId=${event.roleRequest.publicId}`;
    if (event.type === 'RECRUITER_ACCESS_DECIDED')
      return '/candidate/settings#recruiter-access';
    if (event.type === 'COMPANY_OWNER_CHANGED') {
      if (
        event.companyId !== null &&
        event.company &&
        actor.workspaces.includes('recruiter') &&
        (await this.canReadCompany(actor, event.companyId, db))
      )
        return `/recruiter/companies/${event.company.publicId}`;
      return '/candidate/settings#notifications';
    }
    if (event.type === 'PROCESSING_FAILED')
      return '/admin/notifications/operations';
    if (row.workspace === 'candidate' && event.application)
      return `/candidate/applications/${event.application.publicId}`;
    if (row.workspace === 'recruiter' && event.application && event.company)
      return `/recruiter/companies/${event.company.publicId}/applications/${event.application.publicId}`;
    return `/${row.workspace}/notifications`;
  }

  externalSourceCurrent(row: VisibleNotification, now = new Date()): boolean {
    const event = row.event;
    if (event.type === 'RECRUITER_ACCESS_REQUESTED')
      return event.roleRequest?.status === 'PENDING';
    if (event.type.startsWith('INTERVIEW_')) {
      const payload = event.payload as Record<string, unknown>;
      if (event.type === 'INTERVIEW_CANCELLED')
        return (
          !!event.interview &&
          event.interview.scheduleRevision === payload.scheduleRevision &&
          event.interview.status === 'CANCELLED'
        );
      // A closed application has no live schedule, even if legacy data still
      // holds an uncancelled interview; a valid cancellation notice is kept.
      const application = event.application;
      const closed =
        !!application &&
        (application.withdrawnAt !== null ||
          application.currentStage.isTerminal);
      return (
        !closed &&
        !!event.interview &&
        event.interview.scheduleRevision === payload.scheduleRevision &&
        event.interview.status === 'SCHEDULED' &&
        event.interview.endsAt > now
      );
    }
    return true;
  }
}
