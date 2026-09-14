import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../../../generated/prisma/client';
import { PrismaService } from '../../../../database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateUploadingChunkInput {
  channelId: string;
  sha256: string;
  sizeBytes: bigint;
}

export interface ActivateChunkInput {
  messageId: string;
  attachmentId: string;
  attachmentFilename: string;
}

@Injectable()
export class DiscordChunksRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.discordStorageChunk.findUnique({ where: { id } });
  }

  createUploading(
    input: CreateUploadingChunkInput,
    db: DbClient = this.prisma,
  ) {
    return db.discordStorageChunk.create({
      data: {
        channelId: input.channelId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        status: 'UPLOADING',
      },
    });
  }

  markActive(
    id: bigint,
    input: ActivateChunkInput,
    db: DbClient = this.prisma,
  ) {
    return db.discordStorageChunk.update({
      where: { id },
      data: {
        status: 'ACTIVE',
        messageId: input.messageId,
        attachmentId: input.attachmentId,
        attachmentFilename: input.attachmentFilename,
        deletedAt: null,
      },
    });
  }

  markFailed(id: bigint, db: DbClient = this.prisma) {
    return db.discordStorageChunk.update({
      where: { id },
      data: { status: 'FAILED' },
    });
  }

  markMissing(id: bigint, db: DbClient = this.prisma) {
    return db.discordStorageChunk.update({
      where: { id },
      data: { status: 'MISSING' },
    });
  }

  markDeleted(id: bigint, db: DbClient = this.prisma) {
    return db.discordStorageChunk.update({
      where: { id },
      data: { status: 'DELETED', deletedAt: new Date() },
    });
  }
}
