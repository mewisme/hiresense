import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface LockedResumeParsingSource {
  id: bigint;
  resumeId: bigint;
  versionNo: number;
  fileObjectId: bigint;
  originalFilename: string;
  mimeType: string;
  sizeBytes: bigint;
}

@Injectable()
export class ResumeParsingSourceRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCandidateOwnedResumeVersion(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resumeVersion.findFirst({
      where: {
        publicId: resumeVersionId,
        resume: {
          publicId: resumeId,
          candidateProfileId,
          deletedAt: null,
        },
      },
      select: {
        id: true,
        resumeId: true,
        versionNo: true,
        fileObjectId: true,
        createdAt: true,
      },
    });
  }

  async findAvailableResumeVersionById(
    resumeVersionId: bigint,
    db: DbClient = this.prisma,
  ): Promise<LockedResumeParsingSource | null> {
    const source = await db.resumeVersion.findFirst({
      where: {
        id: resumeVersionId,
        resume: { deletedAt: null },
        fileObject: { status: 'ACTIVE', deletedAt: null },
      },
      select: {
        id: true,
        resumeId: true,
        versionNo: true,
        fileObjectId: true,
        fileObject: {
          select: { originalFilename: true, mimeType: true, sizeBytes: true },
        },
      },
    });
    if (!source) return null;
    return {
      id: source.id,
      resumeId: source.resumeId,
      versionNo: source.versionNo,
      fileObjectId: source.fileObjectId,
      originalFilename: source.fileObject.originalFilename,
      mimeType: source.fileObject.mimeType,
      sizeBytes: source.fileObject.sizeBytes,
    };
  }

  async lockCandidateOwnedAvailableResumeVersion(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<LockedResumeParsingSource | null> {
    const rows = await db.$queryRaw<LockedResumeParsingSource[]>(
      Prisma.sql`
        SELECT
          rv.id,
          rv.resume_id AS "resumeId",
          rv.version_no AS "versionNo",
          rv.file_object_id AS "fileObjectId",
          fo.original_filename AS "originalFilename",
          fo.mime_type AS "mimeType",
          fo.size_bytes AS "sizeBytes"
        FROM resume_versions rv
        JOIN resumes r ON r.id = rv.resume_id
        JOIN file_objects fo ON fo.id = rv.file_object_id
        WHERE rv.public_id = ${resumeVersionId}
          AND r.public_id = ${resumeId}
          AND r.candidate_profile_id = ${candidateProfileId}
          AND r.deleted_at IS NULL
          AND fo.status = 'ACTIVE'
          AND fo.deleted_at IS NULL
        FOR UPDATE OF rv
      `,
    );
    return rows[0] ?? null;
  }

  async lockAvailableResumeVersionById(
    resumeVersionId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<LockedResumeParsingSource | null> {
    const rows = await db.$queryRaw<LockedResumeParsingSource[]>(
      Prisma.sql`
        SELECT
          rv.id,
          rv.resume_id AS "resumeId",
          rv.version_no AS "versionNo",
          rv.file_object_id AS "fileObjectId",
          fo.original_filename AS "originalFilename",
          fo.mime_type AS "mimeType",
          fo.size_bytes AS "sizeBytes"
        FROM resume_versions rv
        JOIN resumes r ON r.id = rv.resume_id
        JOIN file_objects fo ON fo.id = rv.file_object_id
        WHERE rv.id = ${resumeVersionId}
          AND r.deleted_at IS NULL
          AND fo.status = 'ACTIVE'
          AND fo.deleted_at IS NULL
        FOR UPDATE OF rv
      `,
    );
    return rows[0] ?? null;
  }
}
