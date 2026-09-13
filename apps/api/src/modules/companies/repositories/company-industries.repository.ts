import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class CompanyIndustriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByCompanyId(companyId: bigint, db: DbClient = this.prisma) {
    return db.companyIndustry.findMany({
      where: { companyId, industry: { isActive: true } },
      include: { industry: true },
      orderBy: { ordinal: 'asc' },
    });
  }

  async replace(
    companyId: bigint,
    industryIds: bigint[],
    db: DbClient = this.prisma,
  ) {
    await db.companyIndustry.deleteMany({ where: { companyId } });
    if (industryIds.length === 0) return { count: 0 };
    return db.companyIndustry.createMany({
      data: industryIds.map((industryId, ordinal) => ({
        companyId,
        industryId,
        ordinal,
      })),
    });
  }
}
