import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface PublishedApplicationJob {
  id: bigint;
  companyId: bigint;
  currentPublishedVersionId: bigint;
}

@Injectable()
export class ApplicationJobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCompanyJobByPublicId(
    jobPublicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.job.findFirst({
      where: { publicId: jobPublicId, companyId },
      select: {
        id: true,
        publicId: true,
        versions: {
          select: {
            id: true,
            publicId: true,
            versionNo: true,
            versionStatus: true,
            title: true,
            publishedAt: true,
          },
          orderBy: { versionNo: 'desc' },
        },
      },
    });
  }

  async lockPublishedByPublicId(
    jobPublicId: string,
    db: Prisma.TransactionClient,
  ): Promise<PublishedApplicationJob | null> {
    const rows = await db.$queryRaw<PublishedApplicationJob[]>(
      Prisma.sql`
        SELECT j.id, j.company_id AS "companyId", j.current_published_version_id AS "currentPublishedVersionId"
        FROM jobs j
        JOIN companies c ON c.id = j.company_id
        JOIN job_versions jv ON jv.id = j.current_published_version_id
        WHERE j.public_id = ${jobPublicId}
          AND j.status = 'PUBLISHED'
          AND j.deleted_at IS NULL
          AND j.current_published_version_id IS NOT NULL
          AND c.status = 'ACTIVE'
          AND c.deleted_at IS NULL
          AND jv.job_id = j.id
          AND jv.version_status = 'PUBLISHED'
          AND jv.published_at IS NOT NULL
          AND (jv.application_deadline IS NULL OR jv.application_deadline > CURRENT_TIMESTAMP)
        FOR SHARE OF j, c, jv
      `,
    );
    return rows[0] ?? null;
  }
}
