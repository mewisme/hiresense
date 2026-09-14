import { describe, expect, it, jest } from '@jest/globals';
import { GoneException, ServiceUnavailableException } from '@nestjs/common';
import type { StorageService } from '../../infrastructure/storage/storage.service';
import {
  DiscordApiError,
  DiscordAttachmentGoneError,
} from '../../infrastructure/storage/providers/discloud/discord/discord.errors';
import type { FileObjectsRepository } from './repositories/file-objects.repository';
import { FileStorageService } from './file-storage.service';

const fileObject = {
  id: 5n,
  storageProvider: 'DISCLOUD',
  bucket: 'resumes',
  objectKey: 'resume.pdf',
  originalFilename: 'resume.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100n,
  sha256: 'a'.repeat(64),
  uploadedByUserId: 1n,
  status: 'ACTIVE',
  createdAt: new Date(),
  deletedAt: null,
};

function createService(error: Error) {
  const get = jest.fn(async () => {
    throw error;
  });
  const findActiveById = jest.fn(async () => fileObject);
  return new FileStorageService(
    { defaultProviderCode: 'DISCLOUD', get } as unknown as StorageService,
    { findActiveById } as unknown as FileObjectsRepository,
  );
}

describe('FileStorageService', () => {
  it('maps Discord provider failures to service unavailable', async () => {
    await expect(
      createService(new DiscordApiError(403, 'Missing Access')).open(5n),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('maps confirmed missing Discord attachments to gone', async () => {
    await expect(
      createService(new DiscordAttachmentGoneError('message-1')).open(5n),
    ).rejects.toBeInstanceOf(GoneException);
  });
});
