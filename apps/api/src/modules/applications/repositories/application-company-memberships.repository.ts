import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class ApplicationCompanyMembershipsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByCompanyPublicIdAndUser(
    companyPublicId: string,
    userId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.companyMembership.findFirst({
      where: { userId, company: { publicId: companyPublicId } },
      include: { company: true },
    });
  }
}
