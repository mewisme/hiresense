import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

import type {
  CompanyMembershipRole,
  CompanyMembershipStatus,
} from '../types/company-membership.type';

type DbClient = PrismaService | Prisma.TransactionClient;

export type ActiveCompanyOwner = Prisma.CompanyMembershipGetPayload<{
  include: { user: { select: { publicId: true; email: true } } };
}>;

export interface CreateCompanyMembershipInput {
  companyId: bigint;
  userId: bigint;

  role: CompanyMembershipRole;
  status: CompanyMembershipStatus;

  joinedAt?: Date;
}

@Injectable()
export class CompanyMembershipsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByCompanyAndUser(
    companyId: bigint,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.companyMembership.findUnique({
      where: {
        companyId_userId: {
          companyId,
          userId,
        },
      },
    });
  }

  findActiveOwners(
    companyId: bigint,
    db: DbClient = this.prisma,
  ): Promise<ActiveCompanyOwner[]> {
    return db.companyMembership.findMany({
      where: { companyId, role: 'OWNER', status: 'ACTIVE' },
      include: { user: { select: { publicId: true, email: true } } },
      orderBy: { id: 'asc' },
    });
  }

  updateOutgoingOwners(
    membershipIds: bigint[],
    status: 'ACTIVE' | 'LEFT',
    db: Prisma.TransactionClient,
  ): Promise<Prisma.BatchPayload> {
    return db.companyMembership.updateMany({
      where: { id: { in: membershipIds } },
      data: { role: 'RECRUITER', status },
    });
  }

  upsertActiveOwner(
    input: { companyId: bigint; userId: bigint; joinedAt: Date },
    db: Prisma.TransactionClient,
  ) {
    return db.companyMembership.upsert({
      where: {
        companyId_userId: { companyId: input.companyId, userId: input.userId },
      },
      create: { ...input, role: 'OWNER', status: 'ACTIVE' },
      update: { role: 'OWNER', status: 'ACTIVE', joinedAt: input.joinedAt },
    });
  }

  findActiveByCompanyAndUser(
    companyId: bigint,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.companyMembership.findFirst({
      where: {
        companyId,
        userId,
        status: 'ACTIVE',
      },
    });
  }

  findActiveByUserId(userId: bigint, db: DbClient = this.prisma) {
    return db.companyMembership.findMany({
      where: {
        userId,
        status: 'ACTIVE',

        company: {
          status: 'ACTIVE',
          deletedAt: null,
        },
      },

      include: {
        company: {
          include: {
            industries: {
              include: { industry: true },
              orderBy: { ordinal: 'asc' },
            },
          },
        },
      },

      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  create(input: CreateCompanyMembershipInput, db: DbClient = this.prisma) {
    return db.companyMembership.create({
      data: {
        companyId: input.companyId,

        userId: input.userId,

        role: input.role,

        status: input.status,

        joinedAt: input.joinedAt,
      },
    });
  }
}
