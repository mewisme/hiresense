import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateResumeParseProfileInput {
  parseRunId: bigint;
  resumeVersionId: bigint;
  schemaVersion: string;
  profileFileObjectId: bigint;
  sha256: string;
  sizeBytes: bigint;
}

@Injectable()
export class ResumeParseProfilesRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(input: CreateResumeParseProfileInput, db: DbClient = this.prisma) {
    return db.resumeParseProfile.create({
      data: {
        parseRunId: input.parseRunId,
        resumeVersionId: input.resumeVersionId,
        schemaVersion: input.schemaVersion,
        profileFileObjectId: input.profileFileObjectId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
      },
    });
  }

  findByParseRunId(parseRunId: bigint, db: DbClient = this.prisma) {
    return db.resumeParseProfile.findUnique({ where: { parseRunId } });
  }

  findLatestByResumeVersionId(
    resumeVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resumeParseProfile.findFirst({
      where: { resumeVersionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.resumeParseProfile.findUnique({ where: { id } });
  }

  async lockById(id: bigint, db: Prisma.TransactionClient) {
    await db.$queryRaw(
      Prisma.sql`SELECT id FROM resume_parse_profiles WHERE id = ${id} FOR UPDATE`,
    );
  }
}
