import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateAuthSessionInput {
  userId: bigint;
  expiresAt: Date;

  deviceName?: string;
  userAgent?: string;
  ipAddress?: string;
}

@Injectable()
export class AuthSessionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(input: CreateAuthSessionInput, db: DbClient = this.prisma) {
    return db.authSession.create({
      data: {
        userId: input.userId,

        // Temporary value.
        // It will be replaced by the real refresh-token hash
        // before the transaction commits.
        refreshTokenHash: randomBytes(32).toString('hex'),

        expiresAt: input.expiresAt,

        deviceName: input.deviceName,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      },
    });
  }

  updateRefreshTokenHash(
    sessionId: bigint,
    refreshTokenHash: string,
    db: DbClient = this.prisma,
  ) {
    return db.authSession.update({
      where: {
        id: sessionId,
      },
      data: {
        refreshTokenHash,
      },
    });
  }

  findByPublicIdWithUser(publicId: string) {
    return this.prisma.authSession.findUnique({
      where: {
        publicId,
      },
      include: {
        user: {
          include: {
            userRoles: {
              include: {
                role: true,
              },
            },
          },
        },
      },
    });
  }

  async rotateRefreshToken(input: {
    sessionId: bigint;
    expectedCurrentHash: string;
    nextHash: string;
    usedAt: Date;
    expiresAt: Date;
  }): Promise<boolean> {
    const result = await this.prisma.authSession.updateMany({
      where: {
        id: input.sessionId,

        refreshTokenHash: input.expectedCurrentHash,

        revokedAt: null,

        expiresAt: {
          gt: input.usedAt,
        },
      },

      data: {
        refreshTokenHash: input.nextHash,

        lastUsedAt: input.usedAt,

        expiresAt: input.expiresAt,
      },
    });

    return result.count === 1;
  }

  /**
   * Revokes every live session of the user (optionally sparing one) together
   * with its push subscriptions and pending deliveries. Returns the public ids
   * of the sessions that were revoked.
   */
  async revokeAllForUser(
    userId: bigint,
    db: Prisma.TransactionClient,
    exceptSessionId?: bigint,
  ): Promise<string[]> {
    const now = new Date();
    const where = {
      userId,
      revokedAt: null,
      ...(exceptSessionId === undefined
        ? {}
        : { id: { not: exceptSessionId } }),
    };
    const sessions = await db.authSession.findMany({
      where,
      select: { id: true, publicId: true },
    });
    if (sessions.length === 0) return [];
    const ids = sessions.map((session) => session.id);
    await db.authSession.updateMany({
      where: { id: { in: ids }, revokedAt: null },
      data: { revokedAt: now },
    });
    const subscriptions = await db.webPushSubscription.findMany({
      where: { sessionId: { in: ids }, revokedAt: null },
      select: { id: true },
    });
    if (subscriptions.length > 0) {
      const subscriptionIds = subscriptions.map((s) => s.id);
      await db.webPushSubscription.updateMany({
        where: { id: { in: subscriptionIds } },
        data: { revokedAt: now },
      });
      await db.notificationDelivery.updateMany({
        where: { subscriptionId: { in: subscriptionIds }, status: 'PENDING' },
        data: { status: 'SKIPPED' },
      });
    }
    return sessions.map((session) => session.publicId);
  }

  async revoke(
    sessionId: bigint,
    userId: bigint,
    db?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const run = async (tx: Prisma.TransactionClient) => {
      const now = new Date();
      const result = await tx.authSession.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (result.count === 1) {
        const revokedSubs = await tx.webPushSubscription.findMany({
          where: { sessionId, userId, revokedAt: null },
          select: { id: true },
        });
        if (revokedSubs.length > 0) {
          const subIds = revokedSubs.map((s) => s.id);
          await tx.webPushSubscription.updateMany({
            where: { id: { in: subIds } },
            data: { revokedAt: now },
          });
          await tx.notificationDelivery.updateMany({
            where: { subscriptionId: { in: subIds }, status: 'PENDING' },
            data: { status: 'SKIPPED' },
          });
        }
      }
      return result.count === 1;
    };

    if (db) return run(db);
    return this.prisma.$transaction(run);
  }
}
