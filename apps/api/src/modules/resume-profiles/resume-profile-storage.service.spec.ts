import { createHash } from 'node:crypto';
import {
  InternalServerErrorException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import type { FileStorageService } from '../files/file-storage.service';
import {
  RESUME_PROFILE_CORRECTION_MAX_BYTES,
  RESUME_PROFILE_MAX_BYTES,
  RESUME_PROFILES_BUCKET,
} from './resume-profile.constants';
import { ResumeProfileStorageService } from './resume-profile-storage.service';
import { createResumeProfileObjectKey } from './utils/resume-profile-object-key.util';

function sha(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function createService() {
  const store = jest.fn<FileStorageService['store']>();
  const readBuffer = jest.fn<FileStorageService['readBuffer']>();
  const remove = jest.fn<FileStorageService['delete']>();
  const service = new ResumeProfileStorageService({
    store,
    readBuffer,
    delete: remove,
  } as unknown as FileStorageService);
  return { service, store, readBuffer, remove };
}

describe('createResumeProfileObjectKey', () => {
  it('builds kind/parent/uuid.json keys', () => {
    expect(createResumeProfileObjectKey('profiles', 12n)).toMatch(
      /^profiles\/12\/[0-9a-f-]{36}\.json$/,
    );
    expect(createResumeProfileObjectKey('corrections', 3n)).toMatch(
      /^corrections\/3\/[0-9a-f-]{36}\.json$/,
    );
  });
});

describe('ResumeProfileStorageService', () => {
  it('stores serialized JSON in the resume-profiles bucket', async () => {
    const { service, store } = createService();
    const json = { schemaVersion: 'profile-1', value: 'Nguyễn' };
    const bytes = Buffer.from(JSON.stringify(json), 'utf8');
    store.mockImplementation(async (input) => {
      const chunks: Buffer[] = [];
      for await (const chunk of input.content) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
      return {
        fileObject: { id: 31n, sha256: sha(bytes), sizeBytes: input.sizeBytes },
        url: 'u',
      } as never;
    });

    await expect(service.save('profiles', 7n, json, 9n)).resolves.toEqual({
      fileObjectId: 31n,
      sha256: sha(bytes),
      sizeBytes: BigInt(bytes.length),
    });
    expect(store).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: RESUME_PROFILES_BUCKET,
        objectKey: expect.stringMatching(/^profiles\/7\/.+\.json$/),
        originalFilename: 'profile.json',
        mimeType: 'application/json',
        sizeBytes: BigInt(bytes.length),
        uploadedByUserId: 9n,
      }),
    );
  });

  it('rejects oversize profiles and corrections before storing', async () => {
    const { service, store } = createService();
    await expect(
      service.save(
        'profiles',
        1n,
        { text: 'x'.repeat(RESUME_PROFILE_MAX_BYTES) },
        9n,
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(
      service.save(
        'corrections',
        1n,
        { text: 'x'.repeat(RESUME_PROFILE_CORRECTION_MAX_BYTES) },
        9n,
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(store).not.toHaveBeenCalled();
  });

  it('loads and verifies a stored profile', async () => {
    const { service, readBuffer } = createService();
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'profile-1' }));
    readBuffer.mockResolvedValue({ buffer: bytes, fileObject: {} } as never);
    await expect(service.load(5n, sha(bytes))).resolves.toEqual({
      schemaVersion: 'profile-1',
    });
  });

  it('roundtrips a full-source profile larger than the old read limit', async () => {
    const { service, store, readBuffer } = createService();
    const text = '界😀'.repeat(180_000);
    const document = { schemaVersion: 'profile-1', source: { text } };
    let stored: Buffer | undefined;
    store.mockImplementation(async (input) => {
      const chunks: Buffer[] = [];
      for await (const chunk of input.content) chunks.push(chunk as Buffer);
      stored = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      return {
        fileObject: {
          id: 5n,
          sha256: sha(stored!),
          sizeBytes: BigInt(stored!.length),
        },
        url: 'u',
      } as never;
    });
    readBuffer.mockImplementation(async (_id, maxBytes) => {
      if (!stored || stored.length > (maxBytes ?? Number.MAX_SAFE_INTEGER))
        throw new PayloadTooLargeException();
      return { buffer: stored, fileObject: {} } as never;
    });
    const saved = await service.save('profiles', 7n, document, 9n);
    const loaded = await service.load<typeof document>(
      saved.fileObjectId,
      saved.sha256,
    );
    expect(loaded.source.text).toBe(text);
  });

  it('throws on sha256 mismatch', async () => {
    const { service, readBuffer } = createService();
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'profile-1' }));
    readBuffer.mockResolvedValue({ buffer: bytes, fileObject: {} } as never);
    await expect(service.load(5n, 'f'.repeat(64))).rejects.toThrow(
      'Stored profile failed integrity check',
    );
  });

  it('throws on a wrong schema version', async () => {
    const { service, readBuffer } = createService();
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'profile-9' }));
    readBuffer.mockResolvedValue({ buffer: bytes, fileObject: {} } as never);
    await expect(service.load(5n, sha(bytes))).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('swallows delete failures on remove', async () => {
    const { service, remove } = createService();
    remove.mockRejectedValue(new Error('r2 down'));
    await expect(service.remove(5n)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith(5n);
  });
});
