import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobVersionLocationInput {
  jobVersionId: string;
  displayName: string;
  city?: string | null;
  region?: string | null;
  countryCode?: string | null;
  ordinal: number;
}

@Injectable()
export class JobVersionLocationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  createMany(
    inputs: CreateJobVersionLocationInput[],
    db: DbClient = this.prisma,
  ) {
    if (inputs.length === 0) return Promise.resolve({ count: 0 });
    return db.jobVersionLocation.createMany({ data: inputs });
  }

  findByJobVersionId(jobVersionId: string, db: DbClient = this.prisma) {
    return db.jobVersionLocation.findMany({
      where: { jobVersionId },
      orderBy: { ordinal: 'asc' },
    });
  }

  deleteByJobVersionId(jobVersionId: string, db: DbClient = this.prisma) {
    return db.jobVersionLocation.deleteMany({ where: { jobVersionId } });
  }
}
