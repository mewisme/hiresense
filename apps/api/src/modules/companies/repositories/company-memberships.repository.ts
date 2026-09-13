import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

import type {
  CompanyMembershipRole,
  CompanyMembershipStatus,
} from '../types/company-membership.type';

type DbClient = PrismaService | Prisma.TransactionClient;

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

  findActiveWithCompany(
    companyPublicId: string,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.companyMembership.findFirst({
      where: {
        userId,
        status: 'ACTIVE',

        company: {
          publicId: companyPublicId,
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
