import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  Injectable,
  InternalServerErrorException,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileStorageService } from '../files/file-storage.service';
import {
  RESUME_PROFILE_CORRECTION_MAX_BYTES,
  RESUME_PROFILE_MAX_BYTES,
  RESUME_PROFILE_MIME,
  RESUME_PROFILE_READ_MAX_BYTES,
  RESUME_PROFILE_SCHEMA_VERSION,
  RESUME_PROFILES_BUCKET,
} from './resume-profile.constants';
import {
  createResumeProfileObjectKey,
  type ResumeProfileObjectKind,
} from './utils/resume-profile-object-key.util';

export interface SavedResumeProfileObject {
  fileObjectId: bigint;
  sha256: string;
  sizeBytes: bigint;
}

@Injectable()
export class ResumeProfileStorageService {
  private readonly logger = new Logger(ResumeProfileStorageService.name);

  constructor(private readonly fileStorageService: FileStorageService) {}

  async save(
    kind: ResumeProfileObjectKind,
    parentId: bigint,
    json: unknown,
    ownerUserId: bigint,
  ): Promise<SavedResumeProfileObject> {
    const buffer = Buffer.from(JSON.stringify(json), 'utf8');
    const maxBytes =
      kind === 'profiles'
        ? RESUME_PROFILE_MAX_BYTES
        : RESUME_PROFILE_CORRECTION_MAX_BYTES;
    if (buffer.length > maxBytes)
      throw new PayloadTooLargeException('Resume profile is too large');

    const stored = await this.fileStorageService.store({
      bucket: RESUME_PROFILES_BUCKET,
      objectKey: createResumeProfileObjectKey(kind, parentId),
      originalFilename: 'profile.json',
      mimeType: RESUME_PROFILE_MIME,
      sizeBytes: BigInt(buffer.length),
      uploadedByUserId: ownerUserId,
      content: Readable.from(buffer),
    });
    return {
      fileObjectId: stored.fileObject.id,
      sha256:
        stored.fileObject.sha256 ??
        createHash('sha256').update(buffer).digest('hex'),
      sizeBytes: stored.fileObject.sizeBytes,
    };
  }

  async load<T extends { schemaVersion?: unknown }>(
    fileObjectId: bigint,
    expectedSha256: string,
  ): Promise<T> {
    const { buffer } = await this.fileStorageService.readBuffer(
      fileObjectId,
      RESUME_PROFILE_READ_MAX_BYTES,
    );
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (actual !== expectedSha256)
      throw new InternalServerErrorException(
        'Stored profile failed integrity check',
      );
    const parsed = JSON.parse(buffer.toString('utf8')) as T | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.schemaVersion !== RESUME_PROFILE_SCHEMA_VERSION
    )
      throw new InternalServerErrorException(
        'Stored profile has an unsupported schema version',
      );
    return parsed;
  }

  async remove(fileObjectId: bigint): Promise<void> {
    try {
      await this.fileStorageService.delete(fileObjectId);
    } catch (error) {
      this.logger.warn(
        `Failed to delete resume profile object ${fileObjectId.toString()}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
