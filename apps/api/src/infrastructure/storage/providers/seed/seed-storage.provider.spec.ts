import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SeedStorageProvider } from './seed-storage.provider';

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe('SeedStorageProvider', () => {
  let dir: string;
  let provider: SeedStorageProvider;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-storage-'));
    provider = new SeedStorageProvider({
      get: (key: string) => (key === 'storage.seed.dir' ? dir : undefined),
    } as unknown as ConfigService);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips bytes and returns the real sha256', async () => {
    const body = Buffer.from('{"schemaVersion":"profile-1"}');
    const stored = await provider.put({
      fileObjectId: 1n,
      bucket: 'resume-profiles',
      objectKey: 'profiles/7/a.json',
      content: Readable.from([body.subarray(0, 5), body.subarray(5)]),
      contentType: 'application/json',
      sizeBytes: BigInt(body.length),
    });

    expect(stored.sha256).toBe(createHash('sha256').update(body).digest('hex'));
    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.sizeBytes).toBe(BigInt(body.length));

    const reference = {
      fileObjectId: 1n,
      provider: 'SEED',
      bucket: 'resume-profiles',
      objectKey: 'profiles/7/a.json',
      contentType: 'application/json',
    };
    expect(await provider.exists(reference)).toBe(true);
    const opened = await provider.get(reference);
    expect(opened.contentType).toBe('application/json');
    expect((await readAll(opened.stream)).equals(body)).toBe(true);

    await provider.delete(reference);
    expect(
      fs.existsSync(path.join(dir, 'resume-profiles', 'profiles/7/a.json')),
    ).toBe(false);
    await expect(provider.delete(reference)).resolves.toBeUndefined();
  });

  it('removes the file and throws on a size mismatch', async () => {
    await expect(
      provider.put({
        fileObjectId: 2n,
        bucket: 'resume-profiles',
        objectKey: 'profiles/7/b.json',
        content: Readable.from([Buffer.from('abc')]),
        contentType: 'application/json',
        sizeBytes: 10n,
      }),
    ).rejects.toThrow(
      'Storage size mismatch: expected 10 bytes, received 3 bytes',
    );
    expect(
      fs.existsSync(path.join(dir, 'resume-profiles', 'profiles/7/b.json')),
    ).toBe(false);
  });

  it('rejects traversal and absolute keys', async () => {
    const base = {
      fileObjectId: 3n,
      content: Readable.from([Buffer.from('x')]),
      contentType: 'application/json',
      sizeBytes: 1n,
    };
    await expect(
      provider.put({ ...base, bucket: 'resumes', objectKey: '../evil.json' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      provider.put({ ...base, bucket: 'resumes', objectKey: '/abs.json' }),
    ).rejects.toThrow('Invalid storage key');
    await expect(
      provider.put({ ...base, bucket: '../x', objectKey: 'a.json' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('falls back to the demo fixture only for the demo CV locator', async () => {
    const reference = {
      fileObjectId: 4n,
      provider: 'SEED',
      bucket: 'demo',
      objectKey: 'fixtures/demo-cv.pdf',
      contentType: 'application/pdf',
    };
    expect(await provider.exists(reference)).toBe(true);
    const opened = await provider.get(reference);
    expect(opened.contentType).toBe('application/pdf');
    const bytes = await readAll(opened.stream);
    expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('reports other missing objects as not found', async () => {
    const reference = {
      fileObjectId: 5n,
      provider: 'SEED',
      bucket: 'resumes',
      objectKey: 'seed/never-written.pdf',
      contentType: 'application/pdf',
    };
    expect(await provider.exists(reference)).toBe(false);
    await expect(provider.get(reference)).rejects.toThrow(NotFoundException);
    await expect(
      provider.exists({ ...reference, bucket: 'demo' }),
    ).resolves.toBe(false);
  });

  it('prefers a real file over the fixture for the demo locator', async () => {
    const reference = {
      fileObjectId: 6n,
      provider: 'SEED',
      bucket: 'demo',
      objectKey: 'fixtures/demo-cv.pdf',
      contentType: 'application/pdf',
    };
    const body = Buffer.from('real bytes');
    await provider.put({
      fileObjectId: 6n,
      bucket: reference.bucket,
      objectKey: reference.objectKey,
      content: Readable.from([body]),
      contentType: 'application/pdf',
      sizeBytes: BigInt(body.length),
    });
    const opened = await provider.get(reference);
    expect((await readAll(opened.stream)).equals(body)).toBe(true);
  });
});
