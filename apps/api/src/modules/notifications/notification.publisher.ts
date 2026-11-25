import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NotificationWorkspace } from '@hiresense/types';
import type { Prisma } from '../../generated/prisma/client';
import { getAccessibleWorkspaces } from '../auth/utils/role.util';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from '../applications/policies/application-access.policy';
import {
  NotificationEventInput,
  OPERATIONAL_NOTIFICATION_CODES,
} from './notification-event.input';

@Injectable()
export class NotificationPublisher {
  constructor(private readonly config: ConfigService) {}

  async recordEvent(
    input: NotificationEventInput,
    tx: Prisma.TransactionClient,
  ): Promise<{ id: bigint; publicId: string } | null> {
    if (!this.config.get<boolean>('notifications.enabled', false)) return null;
    const payload = this.payload(input);
    const event = await tx.notificationEvent.upsert({
      where: { eventKey: input.eventKey },
      update: {},
      create: {
        eventKey: input.eventKey,
        type: input.type,
        actorUserId: input.actorUserId,
        companyId: input.companyId,
        jobId: input.jobId,
        applicationId: input.applicationId,
        interviewId: input.interviewId,
        roleRequestId: input.roleRequestId,
        payload,
      },
      select: { id: true, publicId: true, createdAt: true },
    });
    // Existing events must not enroll newly-added users on replay.
    const existing = await tx.notification.count({
      where: { eventId: event.id },
    });
    if (existing) return { id: event.id, publicId: event.publicId };
    const audience = new Map<
      string,
      { userId: bigint; workspace: NotificationWorkspace }
    >();
    const enroll = async (userId: bigint, workspace: NotificationWorkspace) => {
      const user = await tx.user.findFirst({
        where: { id: userId, status: 'ACTIVE', deletedAt: null },
        include: { userRoles: { include: { role: true } } },
      });
      if (
        user &&
        getAccessibleWorkspaces(
          user.userRoles.map((entry) => entry.role.code),
        ).includes(workspace)
      )
        audience.set(`${userId}/${workspace}`, { userId, workspace });
    };
    const admins = async (operations: boolean) =>
      tx.user.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          userRoles: { some: { role: { code: 'ADMIN' } } },
          ...(operations
            ? {
                notificationPreferences: {
                  some: {
                    workspace: 'admin',
                    scopeKey: 'GLOBAL',
                    operationsEnabled: true,
                  },
                },
              }
            : {}),
        },
        select: { id: true },
      });
    if (input.type === 'PROCESSING_FAILED') {
      if (
        Object.hasOwn(OPERATIONAL_NOTIFICATION_CODES, input.payload.errorCode)
      )
        for (const user of await admins(true)) await enroll(user.id, 'admin');
    } else if (input.type === 'RECRUITER_ACCESS_REQUESTED') {
      for (const user of await admins(false)) await enroll(user.id, 'admin');
    } else if (input.type === 'RECRUITER_ACCESS_DECIDED') {
      const request = input.roleRequestId
        ? await tx.roleRequest.findUnique({
            where: { id: input.roleRequestId },
            select: { userId: true },
          })
        : null;
      if (request) await enroll(request.userId, 'candidate');
    } else if (input.type === 'COMPANY_OWNER_CHANGED') {
      for (const user of input.payload.affectedUsers)
        await enroll(BigInt(user.userId), 'candidate');
    } else {
      const application = input.applicationId
        ? await tx.application.findUnique({
            where: { id: input.applicationId },
            include: {
              candidateProfile: { select: { userId: true } },
              job: { include: { company: true } },
            },
          })
        : null;
      if (!application)
        throw new Error('Notification event requires an application source');
      if (input.type !== 'INTERVIEW_CONFIRMED')
        await enroll(application.candidateProfile.userId, 'candidate');
      if (input.type !== 'APPLICATION_STAGE_CHANGED') {
        const companyId = application.job.companyId;
        let users: bigint[] = [];
        if (
          application.job.company.status === 'ACTIVE' &&
          application.job.company.deletedAt === null
        ) {
          const members = await tx.companyMembership.findMany({
            where: {
              companyId,
              status: 'ACTIVE',
              role: { in: [...APPLICATION_VIEW_MEMBERSHIP_ROLES] },
            },
            select: { userId: true },
          });
          // Administrators require explicit follow even if they also hold a membership.
          for (const member of members) {
            const admin = await tx.userRole.findFirst({
              where: { userId: member.userId, role: { code: 'ADMIN' } },
              select: { id: true },
            });
            if (!admin) users.push(member.userId);
          }
        }
        if (application.job.company.deletedAt === null) {
          for (const admin of await admins(false)) {
            const prefs = await tx.notificationPreference.findMany({
              where: {
                userId: admin.id,
                workspace: 'recruiter',
                OR: [{ companyId }, { jobId: application.jobId }],
              },
            });
            const follow =
              prefs.find((pref) => pref.jobId === application.jobId)?.follow ??
              prefs.find((pref) => pref.companyId === companyId)?.follow ??
              false;
            if (follow) users.push(admin.id);
          }
        }
        if (input.type.startsWith('INTERVIEW_')) {
          const interview = input.interviewId
            ? await tx.interview.findUnique({
                where: { id: input.interviewId },
                select: { scheduledByUserId: true, interviewerUserId: true },
              })
            : null;
          users = interview
            ? users.filter(
                (id) =>
                  id === interview.scheduledByUserId ||
                  id === interview.interviewerUserId,
              )
            : [];
        }
        for (const userId of users)
          if (!(
            input.type.startsWith('APPLICATION_') &&
            userId === input.actorUserId
          ))
            await enroll(userId, 'recruiter');
      }
    }
    if (audience.size)
      await tx.notification.createMany({
        data: [...audience.values()].map((recipient) => ({
          ...recipient,
          eventId: event.id,
          createdAt: event.createdAt,
        })),
        skipDuplicates: true,
      });
    return { id: event.id, publicId: event.publicId };
  }

  private payload(input: NotificationEventInput): Prisma.InputJsonObject {
    switch (input.type) {
      case 'APPLICATION_SUBMITTED':
      case 'APPLICATION_WITHDRAWN':
      case 'APPLICATION_STAGE_CHANGED':
        return {
          ...(input.payload.stageCode === undefined
            ? {}
            : { stageCode: input.payload.stageCode }),
          ...(input.payload.rejectionReason === undefined
            ? {}
            : { rejectionReason: input.payload.rejectionReason }),
        };
      case 'INTERVIEW_CREATED':
      case 'INTERVIEW_RESCHEDULED':
      case 'INTERVIEW_CANCELLED':
      case 'INTERVIEW_CONFIRMED':
        return { scheduleRevision: input.payload.scheduleRevision };
      case 'PROCESSING_FAILED':
        return {
          sourceType: input.payload.sourceType,
          runPublicId: input.payload.runPublicId,
          errorCode: input.payload.errorCode,
        };
      case 'RECRUITER_ACCESS_REQUESTED':
        return {};
      case 'RECRUITER_ACCESS_DECIDED':
        return { status: input.payload.status };
      case 'COMPANY_OWNER_CHANGED':
        return {
          affectedUsers: input.payload.affectedUsers.map((user) => ({
            userId: user.userId,
            hasCompanyAccess: user.hasCompanyAccess,
            isOwner: user.isOwner,
          })),
        };
    }
  }
}
