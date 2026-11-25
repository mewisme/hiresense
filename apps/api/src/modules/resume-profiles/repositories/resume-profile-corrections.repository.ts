import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateResumeProfileCorrectionInput {
  profileId: bigint;
  fileObjectId: bigint;
  sha256: string;
  sizeBytes: bigint;
  authorUserId: bigint;
}

@Injectable()
export class ResumeProfileCorrectionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Must run inside the caller's transaction after the parent profile row was
   * locked, so concurrent corrections receive distinct, gapless sequences.
   */
  async create(
    input: CreateResumeProfileCorrectionInput,
    db: Prisma.TransactionClient,
  ) {
    const latest = await db.resumeProfileCorrection.aggregate({
      where: { profileId: input.profileId },
      _max: { seq: true },
    });
    return db.resumeProfileCorrection.create({
      data: {
        profileId: input.profileId,
        seq: (latest._max.seq ?? 0) + 1,
        fileObjectId: input.fileObjectId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        authorUserId: input.authorUserId,
      },
    });
  }

  findLatestForProfile(
    profileId: bigint,
    createdAtLte?: Date,
    db: DbClient = this.prisma,
  ) {
    return db.resumeProfileCorrection.findFirst({
      where: {
        profileId,
        ...(createdAtLte ? { createdAt: { lte: createdAtLte } } : {}),
      },
      orderBy: { seq: 'desc' },
    });
  }
}
