import { describe, expect, it, jest } from '@jest/globals';
import { PayloadTooLargeException } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { StorageService } from '../../infrastructure/storage/storage.service';
import type { FileObjectsRepository } from './repositories/file-objects.repository';
import { FileStorageService } from './file-storage.service';

const fileObject = {
  id: 5n,
  storageProvider: 'SEED',
  bucket: 'resume-profiles',
  objectKey: 'profiles/1/a.json',
  originalFilename: 'profile.json',
  mimeType: 'application/json',
  sizeBytes: 10n,
  sha256: 'a'.repeat(64),
  uploadedByUserId: 1n,
  status: 'ACTIVE',
  createdAt: new Date(),
  deletedAt: null,
};

function createService(chunks: Buffer[]) {
  const get = jest.fn(async () => ({
    stream: Readable.from(chunks),
    contentType: 'application/json',
  }));
  const findActiveById = jest.fn(async () => fileObject);
  return new FileStorageService(
    { defaultProviderCode: 'SEED', get } as unknown as StorageService,
    { findActiveById } as unknown as FileObjectsRepository,
  );
}

describe('FileStorageService.readBuffer', () => {
  it('returns the accumulated bytes when under the limit', async () => {
    const service = createService([
      Buffer.from('hello '),
      Buffer.from('world'),
    ]);
    const result = await service.readBuffer(5n, 11);
    expect(result.buffer.toString()).toBe('hello world');
    expect(result.fileObject.id).toBe(5n);
  });

  it('throws PayloadTooLargeException when the object exceeds maxBytes', async () => {
    const service = createService([
      Buffer.from('hello '),
      Buffer.from('world'),
    ]);
    await expect(service.readBuffer(5n, 10)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });
});
