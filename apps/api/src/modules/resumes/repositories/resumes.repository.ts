import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateResumeInput {
  candidateProfileId: bigint;
  name: string;
  isDefault?: boolean;
}

@Injectable()
export class ResumesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.resume.findUnique({ where: { id } });
  }

  findActiveOwnedById(
    id: bigint,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resume.findFirst({
      where: { id, candidateProfileId, deletedAt: null },
    });
  }

  findActiveOwnedByPublicId(
    publicId: string,
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resume.findFirst({
      where: { publicId, candidateProfileId, deletedAt: null },
    });
  }

  findByCandidateProfileId(
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resume.findMany({
      where: { candidateProfileId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  findMostRecentActive(candidateProfileId: bigint, db: DbClient = this.prisma) {
    return db.resume.findFirst({
      where: { candidateProfileId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
    });
  }

  findDefaultActive(candidateProfileId: bigint, db: DbClient = this.prisma) {
    return db.resume.findFirst({
      where: { candidateProfileId, deletedAt: null, isDefault: true },
    });
  }

  countActiveByCandidateProfileId(
    candidateProfileId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resume.count({ where: { candidateProfileId, deletedAt: null } });
  }

  create(input: CreateResumeInput, db: DbClient = this.prisma) {
    return db.resume.create({
      data: {
        candidateProfileId: input.candidateProfileId,
        name: input.name,
        isDefault: input.isDefault ?? false,
      },
    });
  }

  setCurrentVersion(
    id: bigint,
    currentVersionId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.resume.update({ where: { id }, data: { currentVersionId } });
  }

  clearDefaults(candidateProfileId: bigint, db: DbClient = this.prisma) {
    return db.resume.updateMany({
      where: { candidateProfileId, deletedAt: null, isDefault: true },
      data: { isDefault: false },
    });
  }

  setDefault(id: bigint, db: DbClient = this.prisma) {
    return db.resume.update({ where: { id }, data: { isDefault: true } });
  }

  softDelete(id: bigint, db: DbClient = this.prisma) {
    return db.resume.update({
      where: { id },
      data: { isDefault: false, deletedAt: new Date() },
    });
  }

  async lockCandidateProfile(
    candidateProfileId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM candidate_profiles WHERE id = ${candidateProfileId} FOR UPDATE`,
    );

    return rows.length > 0;
  }

  async lockActiveOwnedByPublicId(
    publicId: string,
    candidateProfileId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM resumes WHERE public_id = ${publicId} AND candidate_profile_id = ${candidateProfileId} AND deleted_at IS NULL FOR UPDATE`,
    );

    return rows.length > 0;
  }
}
