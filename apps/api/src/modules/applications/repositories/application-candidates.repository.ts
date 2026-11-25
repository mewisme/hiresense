import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class ApplicationCandidatesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findProfileByUserId(userId: bigint, db: DbClient = this.prisma) {
    return db.candidateProfile.findUnique({ where: { userId } });
  }

  async lockOwnedResumeVersion(
    candidateProfileId: bigint,
    resumeVersionPublicId: string,
    db: Prisma.TransactionClient,
  ): Promise<bigint | null> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`
        SELECT rv.id
        FROM resume_versions rv
        JOIN resumes r ON r.id = rv.resume_id
        JOIN file_objects fo ON fo.id = rv.file_object_id
        WHERE rv.public_id = ${resumeVersionPublicId}
          AND r.candidate_profile_id = ${candidateProfileId}
          AND r.deleted_at IS NULL
          AND fo.status = 'ACTIVE'
          AND fo.deleted_at IS NULL
        FOR SHARE OF rv, r, fo
      `,
    );

    return rows[0]?.id ?? null;
  }

  /**
   * Initial snapshot of a new application: the newest SUCCEEDED parse run of
   * the version, preferring one with a stored profile (same order as the
   * matching snapshot resolution).
   */
  async findLatestSucceededParseRunId(
    resumeVersionId: bigint,
    db: DbClient = this.prisma,
  ): Promise<bigint | null> {
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const run =
      (await db.resumeParseRun.findFirst({
        where: {
          resumeVersionId,
          status: 'SUCCEEDED',
          profiles: { some: {} },
        },
        select: { id: true },
        orderBy,
      })) ??
      (await db.resumeParseRun.findFirst({
        where: { resumeVersionId, status: 'SUCCEEDED' },
        select: { id: true },
        orderBy,
      }));
    return run?.id ?? null;
  }
}
