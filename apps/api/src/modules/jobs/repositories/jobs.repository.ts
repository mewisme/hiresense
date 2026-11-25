import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { JobStatus } from '../types/job-status.type';
import { publicJobCompanyInclude } from './public-job-version.include';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateJobInput {
  companyId: bigint;
  createdByUserId: bigint;
  slug: string;
  status?: JobStatus;
}

@Injectable()
export class JobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.job.findUnique({ where: { id } });
  }

  findActiveById(id: bigint, db: DbClient = this.prisma) {
    return db.job.findFirst({ where: { id, deletedAt: null } });
  }

  findActiveOwnedById(
    id: bigint,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.job.findFirst({ where: { id, companyId, deletedAt: null } });
  }

  findActiveOwnedByPublicId(
    publicId: string,
    companyId: bigint,
    db: DbClient = this.prisma,
  ) {
    return db.job.findFirst({
      where: { publicId, companyId, deletedAt: null },
    });
  }

  findByCompanyAndSlug(
    companyId: bigint,
    slug: string,
    db: DbClient = this.prisma,
  ) {
    return db.job.findUnique({
      where: { companyId_slug: { companyId, slug } },
    });
  }

  findByCompanyId(companyId: bigint, db: DbClient = this.prisma) {
    return db.job.findMany({
      where: { companyId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
    });
  }

  findPublicPublished(companyPublicId?: string, db: DbClient = this.prisma) {
    return db.job.findMany({
      where: {
        status: 'PUBLISHED',
        deletedAt: null,
        currentPublishedVersionId: { not: null },
        company: {
          ...(companyPublicId ? { publicId: companyPublicId } : {}),
          status: 'ACTIVE',
          deletedAt: null,
        },
      },
      include: { company: true },
      orderBy: { firstPublishedAt: 'desc' },
    });
  }

  findPublicPublishedByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.job.findFirst({
      where: {
        publicId,
        status: 'PUBLISHED',
        deletedAt: null,
        currentPublishedVersionId: { not: null },
        company: { status: 'ACTIVE', deletedAt: null },
      },
      include: {
        company: {
          include: {
            ...publicJobCompanyInclude.company.include,
            industries: true,
          },
        },
      },
    });
  }

  create(input: CreateJobInput, db: DbClient = this.prisma) {
    return db.job.create({
      data: {
        companyId: input.companyId,
        createdByUserId: input.createdByUserId,
        slug: input.slug,
        status: input.status ?? 'DRAFT',
      },
    });
  }

  updateStatus(id: bigint, status: JobStatus, db: DbClient = this.prisma) {
    return db.job.update({ where: { id }, data: { status } });
  }

  publish(
    id: bigint,
    versionId: bigint,
    publishedAt: Date,
    firstPublishedAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.job.update({
      where: { id },
      data: {
        currentPublishedVersionId: versionId,
        status: 'PUBLISHED',
        firstPublishedAt,
        closedAt: null,
      },
    });
  }

  pausePublished(id: bigint, db: DbClient = this.prisma) {
    return db.job.updateMany({
      where: { id, status: 'PUBLISHED', deletedAt: null },
      data: { status: 'PAUSED' },
    });
  }

  closePublishedOrPaused(
    id: bigint,
    closedAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.job.updateMany({
      where: { id, status: { in: ['PUBLISHED', 'PAUSED'] }, deletedAt: null },
      data: { status: 'CLOSED', closedAt },
    });
  }

  reopenPausedOrClosed(id: bigint, db: DbClient = this.prisma) {
    return db.job.updateMany({
      where: {
        id,
        status: { in: ['PAUSED', 'CLOSED'] },
        currentPublishedVersionId: { not: null },
        deletedAt: null,
      },
      data: { status: 'PUBLISHED', closedAt: null },
    });
  }

  archiveDraftOrClosed(id: bigint, db: DbClient = this.prisma) {
    return db.job.updateMany({
      where: { id, status: { in: ['DRAFT', 'CLOSED'] }, deletedAt: null },
      data: { status: 'ARCHIVED' },
    });
  }

  softDeleteDraftClosedOrArchived(
    id: bigint,
    deletedAt: Date,
    db: DbClient = this.prisma,
  ) {
    return db.job.updateMany({
      where: {
        id,
        status: { in: ['DRAFT', 'CLOSED', 'ARCHIVED'] },
        deletedAt: null,
      },
      data: { status: 'ARCHIVED', deletedAt },
    });
  }

  async lockActiveOwnedByPublicId(
    publicId: string,
    companyId: bigint,
    db: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM jobs WHERE public_id = ${publicId} AND company_id = ${companyId} AND deleted_at IS NULL FOR UPDATE`,
    );

    return rows.length > 0;
  }
}
