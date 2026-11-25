import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class SavedJobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  find(candidateProfileId: bigint, jobId: bigint, db: DbClient = this.prisma) {
    return db.savedJob.findUnique({
      where: { candidateProfileId_jobId: { candidateProfileId, jobId } },
    });
  }

  list(candidateProfileId: bigint, db: DbClient = this.prisma) {
    return db.savedJob.findMany({
      where: { candidateProfileId },
      orderBy: [{ savedAt: 'desc' }, { id: 'desc' }],
      // Bound the fan-out: each row triggers a detail query in the service.
      take: 200,
      select: { savedAt: true, job: { select: { publicId: true } } },
    });
  }

  save(candidateProfileId: bigint, jobId: bigint, db: DbClient = this.prisma) {
    return db.savedJob.upsert({
      where: { candidateProfileId_jobId: { candidateProfileId, jobId } },
      create: { candidateProfileId, jobId },
      update: {},
    });
  }

  unsave(
    candidateProfileId: bigint,
    jobId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.savedJob.deleteMany({ where: { candidateProfileId, jobId } });
  }
}
