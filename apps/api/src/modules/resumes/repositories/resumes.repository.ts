import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateResumeInput {
  candidateProfileId: bigint;
  name: string;
  nameIsCustom: boolean;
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
        nameIsCustom: input.nameIsCustom,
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

  /**
   * A new file becomes the current version: the suggestion derived from the
   * previous file is dropped. An automatic name falls back to the new file
   * name; a custom name is left alone (`automaticName` null).
   */
  switchCurrentVersion(
    id: bigint,
    currentVersionId: bigint,
    automaticName: string | null,
    db: DbClient = this.prisma,
  ) {
    return db.resume.update({
      where: { id },
      data: {
        currentVersionId,
        suggestedName: null,
        ...(automaticName === null ? {} : { name: automaticName }),
      },
    });
  }

  setName(
    id: bigint,
    data: { name: string; nameIsCustom: boolean },
    db: DbClient = this.prisma,
  ) {
    return db.resume.update({ where: { id }, data });
  }

  /**
   * Persists the model-suggested name of a SUCCEEDED parse run. Must run in
   * the transaction that marked the run succeeded. The resume row lock
   * serializes it with renames and new versions; it is skipped when the resume
   * is deleted, the version is no longer current, or a newer SUCCEEDED run of
   * the same version exists. The suggestion is always stored; the effective
   * name only changes while the name is not custom. A null suggestion keeps
   * the best earlier one.
   */
  async applySuggestedNameForParseRun(
    parseRunId: bigint,
    suggestedName: string | null,
    db: Prisma.TransactionClient,
  ): Promise<void> {
    if (suggestedName === null) return;
    const run = await db.resumeParseRun.findUnique({
      where: { id: parseRunId },
      select: {
        id: true,
        status: true,
        createdAt: true,
        resumeVersionId: true,
        resumeVersion: { select: { resumeId: true } },
      },
    });
    if (!run || run.status !== 'SUCCEEDED') return;

    const resumeId = run.resumeVersion.resumeId;
    const locked = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM resumes WHERE id = ${resumeId} AND deleted_at IS NULL FOR UPDATE`,
    );
    if (locked.length === 0) return;

    const resume = await db.resume.findUnique({ where: { id: resumeId } });
    if (!resume || resume.currentVersionId !== run.resumeVersionId) return;

    const newer = await db.resumeParseRun.findFirst({
      where: {
        resumeVersionId: run.resumeVersionId,
        status: 'SUCCEEDED',
        OR: [
          { createdAt: { gt: run.createdAt } },
          { createdAt: run.createdAt, id: { gt: run.id } },
        ],
      },
      select: { id: true },
    });
    if (newer) return;

    await db.resume.update({
      where: { id: resumeId },
      data: {
        suggestedName,
        ...(resume.nameIsCustom ? {} : { name: suggestedName }),
      },
    });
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
