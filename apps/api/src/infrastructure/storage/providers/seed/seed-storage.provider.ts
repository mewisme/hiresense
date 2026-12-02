import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { StorageProvider } from '../../storage-provider.interface';
import type {
  StoredObject,
  StoredObjectStream,
  StorageObjectReference,
  StoragePutInput,
} from '../../storage.types';

const DEMO_FIXTURE_BUCKET = 'demo';
const DEMO_FIXTURE_OBJECT_KEY = 'fixtures/demo-cv.pdf';

function isDemoFixtureLocator(reference: StorageObjectReference): boolean {
  return (
    reference.bucket === DEMO_FIXTURE_BUCKET &&
    reference.objectKey === DEMO_FIXTURE_OBJECT_KEY
  );
}

/**
 * Disk-backed provider for development and CI. Objects live under
 * `<storage.seed.dir>/<bucket>/<objectKey>`. Reads of keys that were never
 * written fall back to the demo fixture only for the seeded demo CV locator
 * (`demo` / `fixtures/demo-cv.pdf`); every other missing object is not found.
 */
@Injectable()
export class SeedStorageProvider implements StorageProvider {
  readonly code = 'SEED';

  private readonly rootDir: string;

  constructor(configService: ConfigService) {
    this.rootDir = path.resolve(
      configService.get<string>('storage.seed.dir') ??
        path.resolve(process.cwd(), '.local/seed-storage'),
    );
  }

  private resolveFixturePath(): string {
    const candidates = [
      path.resolve(
        process.cwd(),
        'apps/api/test/fixtures/demo/cv-an-nguyen.pdf',
      ),
      path.resolve(
        __dirname,
        '../../../../../../apps/api/test/fixtures/demo/cv-an-nguyen.pdf',
      ),
      path.resolve(
        __dirname,
        '../../../../../test/fixtures/demo/cv-an-nguyen.pdf',
      ),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return candidates[0];
  }

  private assertSafeSegment(value: string): void {
    if (
      !value ||
      value.includes('..') ||
      value.startsWith('/') ||
      value.startsWith('\\') ||
      value.includes('\0') ||
      path.isAbsolute(value)
    ) {
      throw new BadRequestException('Invalid storage key');
    }
  }

  private resolveDiskPath(bucket: string, objectKey: string): string {
    this.assertSafeSegment(bucket);
    this.assertSafeSegment(objectKey);
    const target = path.resolve(this.rootDir, bucket, objectKey);
    const relative = path.relative(this.rootDir, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new BadRequestException('Invalid storage key');
    }
    return target;
  }

  async put(input: StoragePutInput): Promise<StoredObject> {
    const target = this.resolveDiskPath(input.bucket, input.objectKey);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });

    const hash = createHash('sha256');
    let byteCount = 0n;
    const countingStream = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        byteCount += BigInt(chunk.length);
        hash.update(chunk);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(
        input.content,
        countingStream,
        fs.createWriteStream(target),
      );
    } catch (error) {
      await fs.promises.rm(target, { force: true });
      throw error;
    }

    if (byteCount !== input.sizeBytes) {
      await fs.promises.rm(target, { force: true });
      throw new BadRequestException(
        `Storage size mismatch: expected ${input.sizeBytes.toString()} bytes, received ${byteCount.toString()} bytes`,
      );
    }

    return {
      provider: this.code,
      bucket: input.bucket,
      objectKey: input.objectKey,
      sizeBytes: byteCount,
      contentType: input.contentType,
      sha256: hash.digest('hex'),
    };
  }

  async get(reference: StorageObjectReference): Promise<StoredObjectStream> {
    const diskPath = this.resolveDiskPath(
      reference.bucket,
      reference.objectKey,
    );
    if (fs.existsSync(diskPath)) {
      const stat = fs.statSync(diskPath);
      return {
        stream: fs.createReadStream(diskPath),
        contentType: reference.contentType ?? 'application/octet-stream',
        sizeBytes: BigInt(stat.size),
      };
    }

    if (!isDemoFixtureLocator(reference)) {
      throw new NotFoundException('Stored object not found');
    }
    const filePath = this.resolveFixturePath();
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('Seed fixture file not found');
    }
    const stat = fs.statSync(filePath);
    return {
      stream: fs.createReadStream(filePath),
      contentType: 'application/pdf',
      sizeBytes: BigInt(stat.size),
    };
  }

  async delete(reference: StorageObjectReference): Promise<void> {
    const diskPath = this.resolveDiskPath(
      reference.bucket,
      reference.objectKey,
    );
    await fs.promises.rm(diskPath, { force: true });
  }

  async exists(reference: StorageObjectReference): Promise<boolean> {
    const diskPath = this.resolveDiskPath(
      reference.bucket,
      reference.objectKey,
    );
    if (fs.existsSync(diskPath)) return true;
    return (
      isDemoFixtureLocator(reference) &&
      fs.existsSync(this.resolveFixturePath())
    );
  }
}
