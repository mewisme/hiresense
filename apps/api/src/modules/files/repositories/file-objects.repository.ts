import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateFileObjectInput {
  storageProvider: string;
  bucket: string;
  objectKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: bigint;
  uploadedByUserId: bigint;
}

export interface CompleteFileObjectInput {
  sha256: string;
  sizeBytes: bigint;
}

@Injectable()
export class FileObjectsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.fileObject.findUnique({
      where: { id },
    });
  }

  findActiveById(id: bigint, db: DbClient = this.prisma) {
    return db.fileObject.findFirst({
      where: { id, status: 'ACTIVE', deletedAt: null },
    });
  }

  findByObjectReference(
    storageProvider: string,
    bucket: string,
    objectKey: string,
    db: DbClient = this.prisma,
  ) {
    return db.fileObject.findUnique({
      where: {
        storageProvider_bucket_objectKey: {
          storageProvider,
          bucket,
          objectKey,
        },
      },
    });
  }

  createUploading(input: CreateFileObjectInput, db: DbClient = this.prisma) {
    return db.fileObject.create({
      data: {
        storageProvider: input.storageProvider,
        bucket: input.bucket,
        objectKey: input.objectKey,
        originalFilename: input.originalFilename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        uploadedByUserId: input.uploadedByUserId,
        status: 'UPLOADING',
      },
    });
  }

  markActive(
    id: bigint,
    input: CompleteFileObjectInput,
    db: DbClient = this.prisma,
  ) {
    return db.fileObject.update({
      where: { id },
      data: {
        status: 'ACTIVE',
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
      },
    });
  }

  markFailed(id: bigint, db: DbClient = this.prisma) {
    return db.fileObject.update({
      where: { id },
      data: { status: 'FAILED' },
    });
  }

  markDeleted(id: bigint, db: DbClient = this.prisma) {
    return db.fileObject.update({
      where: { id },
      data: {
        status: 'DELETED',
        deletedAt: new Date(),
      },
    });
  }
}
