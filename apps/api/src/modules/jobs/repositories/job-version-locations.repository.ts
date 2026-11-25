import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { jobVersionLocationInclude } from './job-version-location.include';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobVersionLocationInput {
  jobVersionId: bigint;
  displayName: string;
  city?: string | null;
  region?: string | null;
  countryCode?: string | null;
  streetAddress?: string | null;
  ward?: string | null;
  postalCode?: string | null;
  addressText?: string | null;
  provinceId?: bigint | null;
  wardId?: bigint | null;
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

  findByJobVersionId(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersionLocation.findMany({
      where: { jobVersionId },
      include: jobVersionLocationInclude,
      orderBy: { ordinal: 'asc' },
    });
  }

  deleteByJobVersionId(jobVersionId: bigint, db: DbClient = this.prisma) {
    return db.jobVersionLocation.deleteMany({ where: { jobVersionId } });
  }
}
