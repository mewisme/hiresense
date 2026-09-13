import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { SystemRecruitmentStageCode } from '../types/recruitment-stage.type';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class RecruitmentStagesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.recruitmentStage.findUnique({ where: { id } });
  }

  findActiveSystemByCode(
    code: SystemRecruitmentStageCode,
    db: DbClient = this.prisma,
  ) {
    return db.recruitmentStage.findFirst({
      where: { companyId: null, code, isActive: true },
    });
  }

  findActiveSystem(db: DbClient = this.prisma) {
    return db.recruitmentStage.findMany({
      where: { companyId: null, isActive: true },
      orderBy: [{ ordinal: 'asc' }, { code: 'asc' }],
    });
  }

  findActiveForCompanyByPublicId(
    publicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.recruitmentStage.findFirst({
      where: {
        publicId,
        isActive: true,
        OR: [{ companyId: null }, { companyId }],
      },
    });
  }

  findActiveForCompany(companyId: bigint, db: DbClient = this.prisma) {
    return db.recruitmentStage.findMany({
      where: {
        isActive: true,
        OR: [{ companyId: null }, { companyId }],
      },
      orderBy: [{ ordinal: 'asc' }, { code: 'asc' }],
    });
  }

  findActiveSystemByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.recruitmentStage.findFirst({
      where: {
        publicId,
        companyId: null,
        isActive: true,
      },
    });
  }
}
