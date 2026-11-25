import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { R2StorageProvider } from './r2-storage.provider';
import type { StorageR2Config } from '../../../../config/storage.config';

const mockSend = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUploadDone = jest.fn<() => Promise<unknown>>();

jest.mock('@aws-sdk/client-s3', () => {
  return {
    S3Client: jest.fn().mockImplementation(() => ({
      send: mockSend,
    })),
    GetObjectCommand: jest.fn().mockImplementation((args: unknown) => args),
    HeadObjectCommand: jest.fn().mockImplementation((args: unknown) => args),
    DeleteObjectCommand: jest.fn().mockImplementation((args: unknown) => args),
  };
});

jest.mock('@aws-sdk/lib-storage', () => {
  return {
    Upload: jest
      .fn()
      .mockImplementation((options: { params: { Body: Readable } }) => {
        return {
          done: async () => {
            // Drain the stream so Transform processes all chunks
            for await (const _ of options.params.Body) {
              // consuming stream
            }
            return mockUploadDone();
          },
        };
      }),
  };
});

function createConfigService(r2Config?: StorageR2Config): ConfigService {
  return {
    get: jest.fn((key: string) => {
      if (key === 'storage.r2') return r2Config;
      return undefined;
    }),
  } as unknown as ConfigService;
}

const defaultR2Config: StorageR2Config = {
  accountId: 'test-account',
  accessKeyId: 'test-key',
  secretAccessKey: 'test-secret',
  bucket: 'hiresense-storage',
  publicUrl: 'https://cdn.example.com',
  endpoint: 'https://test-account.r2.cloudflarestorage.com',
};

describe('R2StorageProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockReset();
    mockUploadDone.mockReset();
    mockUploadDone.mockResolvedValue({});
  });

  it('fails with ServiceUnavailableException when R2 is not configured', async () => {
    const provider = new R2StorageProvider(createConfigService(undefined));

    await expect(
      provider.get({
        fileObjectId: 1n,
        provider: 'R2',
        bucket: 'resumes',
        objectKey: 'doc.pdf',
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    await expect(
      provider.exists({
        fileObjectId: 1n,
        provider: 'R2',
        bucket: 'resumes',
        objectKey: 'doc.pdf',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('computes correct SHA-256 over multi-chunk stream during put', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const chunk1 = Buffer.from('Hello, ');
    const chunk2 = Buffer.from('World!');
    const expectedSha256 = createHash('sha256')
      .update(Buffer.concat([chunk1, chunk2]))
      .digest('hex');

    const stream = Readable.from([chunk1, chunk2]);

    const result = await provider.put({
      fileObjectId: 10n,
      bucket: 'resumes',
      objectKey: 'candidate/cv.pdf',
      content: stream,
      contentType: 'application/pdf',
      sizeBytes: BigInt(chunk1.length + chunk2.length),
    });

    expect(result.provider).toBe('R2');
    expect(result.bucket).toBe('resumes');
    expect(result.objectKey).toBe('candidate/cv.pdf');
    expect(result.sha256).toBe(expectedSha256);
    expect(result.sizeBytes).toBe(BigInt(chunk1.length + chunk2.length));
    expect(result.url).toBeUndefined();
  });

  it('stores resume-profiles objects under the resume-profiles/ prefix of the same R2 bucket', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const body = Buffer.from('{"schemaVersion":"profile-1"}');

    const result = await provider.put({
      fileObjectId: 11n,
      bucket: 'resume-profiles',
      objectKey: 'profiles/5/abc.json',
      content: Readable.from([body]),
      contentType: 'application/json',
      sizeBytes: BigInt(body.length),
    });

    expect(result.bucket).toBe('resume-profiles');
    expect(result.url).toBeUndefined();

    mockSend.mockResolvedValueOnce({});
    await provider.delete({
      fileObjectId: 11n,
      provider: 'R2',
      bucket: 'resume-profiles',
      objectKey: 'profiles/5/abc.json',
    });
    expect(mockSend).toHaveBeenCalledWith({
      Bucket: 'hiresense-storage',
      Key: 'resume-profiles/profiles/5/abc.json',
    });
  });

  it('stores company-assets objects under the company-assets/ prefix of the same R2 bucket', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const body = Buffer.from('logo-bytes');

    const result = await provider.put({
      fileObjectId: 12n,
      bucket: 'company-assets',
      objectKey: '01K50M2ABC12/logo-abcdef0123456789.png',
      content: Readable.from([body]),
      contentType: 'image/png',
      sizeBytes: BigInt(body.length),
    });

    expect(result.bucket).toBe('company-assets');
    expect(result.url).toBeUndefined();

    mockSend.mockResolvedValueOnce({});
    await provider.delete({
      fileObjectId: 12n,
      provider: 'R2',
      bucket: 'company-assets',
      objectKey: '01K50M2ABC12/logo-abcdef0123456789.png',
    });
    expect(mockSend).toHaveBeenCalledWith({
      Bucket: 'hiresense-storage',
      Key: 'company-assets/01K50M2ABC12/logo-abcdef0123456789.png',
    });
  });

  it('returns encoded public URL for avatars and no public URL for resumes', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const buffer = Buffer.from('avatar-image-data');
    const stream = Readable.from([buffer]);

    const result = await provider.put({
      fileObjectId: 20n,
      bucket: 'avatars',
      objectKey: 'users/123/profile photo.png',
      content: stream,
      contentType: 'image/png',
      sizeBytes: BigInt(buffer.length),
    });

    expect(result.bucket).toBe('avatars');
    expect(result.url).toBe(
      'https://cdn.example.com/avatars/users/123/profile%20photo.png',
    );
  });

  it('aborts and cleans up when uploaded stream is truncated', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const buffer = Buffer.from('short data');
    const stream = Readable.from([buffer]);
    mockSend.mockResolvedValueOnce({}); // for DeleteObjectCommand

    await expect(
      provider.put({
        fileObjectId: 30n,
        bucket: 'resumes',
        objectKey: 'truncated.pdf',
        content: stream,
        contentType: 'application/pdf',
        sizeBytes: 1000n, // declared 1000, actual 10
      }),
    ).rejects.toThrow(BadRequestException);

    // Verify compensating delete was called
    expect(mockSend).toHaveBeenCalled();
  });

  it('rejects unsupported logical buckets', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    const stream = Readable.from([Buffer.from('test')]);

    await expect(
      provider.put({
        fileObjectId: 40n,
        bucket: 'unsupported-bucket',
        objectKey: 'file.txt',
        content: stream,
        contentType: 'text/plain',
        sizeBytes: 4n,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('returns false on 404 for exists, but throws ServiceUnavailableException on 403 or timeout', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );

    mockSend.mockRejectedValueOnce({
      name: 'NotFound',
      $metadata: { httpStatusCode: 404 },
    });
    const existsResult = await provider.exists({
      fileObjectId: 50n,
      provider: 'R2',
      bucket: 'resumes',
      objectKey: 'missing.pdf',
    });
    expect(existsResult).toBe(false);

    mockSend.mockRejectedValueOnce({
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    });
    await expect(
      provider.exists({
        fileObjectId: 50n,
        provider: 'R2',
        bucket: 'resumes',
        objectKey: 'forbidden.pdf',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws NotFoundException on 404 during get', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    mockSend.mockRejectedValueOnce({
      name: 'NoSuchKey',
      $metadata: { httpStatusCode: 404 },
    });

    await expect(
      provider.get({
        fileObjectId: 60n,
        provider: 'R2',
        bucket: 'resumes',
        objectKey: 'not-found.pdf',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('is idempotent when deleting non-existent object', async () => {
    const provider = new R2StorageProvider(
      createConfigService(defaultR2Config),
    );
    mockSend.mockRejectedValueOnce({
      name: 'NoSuchKey',
      $metadata: { httpStatusCode: 404 },
    });

    await expect(
      provider.delete({
        fileObjectId: 70n,
        provider: 'R2',
        bucket: 'resumes',
        objectKey: 'already-gone.pdf',
      }),
    ).resolves.toBeUndefined();
  });
});
