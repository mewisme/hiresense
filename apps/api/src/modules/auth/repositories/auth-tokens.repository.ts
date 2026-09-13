import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class AuthTokensRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(
    input: {
      userId: bigint;
      tokenType: string;
      tokenHash: string;
      expiresAt: Date;
    },
    db: DbClient = this.prisma,
  ) {
    return db.authToken.create({ data: input });
  }

  findUsable(
    tokenType: string,
    tokenHash: string,
    now: Date,
    db: DbClient = this.prisma,
  ) {
    return db.authToken.findFirst({
      where: { tokenType, tokenHash, consumedAt: null, expiresAt: { gt: now } },
      include: { user: true },
    });
  }

  findByHash(tokenType: string, tokenHash: string, db: DbClient = this.prisma) {
    return db.authToken.findFirst({
      where: { tokenType, tokenHash },
      include: { user: true },
    });
  }

  consume(id: bigint, consumedAt: Date, db: DbClient = this.prisma) {
    return db.authToken.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt },
    });
  }

  invalidate(
    userId: bigint,
    tokenType: string,
    consumedAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.authToken.updateMany({
      where: { userId, tokenType, consumedAt: null },
      data: { consumedAt },
    });
  }
}
