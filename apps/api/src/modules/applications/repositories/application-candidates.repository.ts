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
}
