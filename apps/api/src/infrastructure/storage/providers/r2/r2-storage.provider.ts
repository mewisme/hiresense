import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { StorageR2Config } from '../../../../config/storage.config';
import type { StorageProvider } from '../../storage-provider.interface';
import type {
  StorageObjectReference,
  StoragePutInput,
  StoredObject,
  StoredObjectStream,
} from '../../storage.types';

function isNotFoundS3Error(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? error.name : undefined;
  const metadata = '$metadata' in error ? error.$metadata : undefined;
  const status =
    metadata && typeof metadata === 'object' && 'httpStatusCode' in metadata
      ? metadata.httpStatusCode
      : undefined;
  return name === 'NotFound' || name === 'NoSuchKey' || status === 404;
}

@Injectable()
export class R2StorageProvider implements StorageProvider {
  readonly code = 'R2';

  private readonly s3Client: S3Client | null = null;
  private readonly bucket: string = '';
  private readonly publicUrl: string = '';

  constructor(configService: ConfigService) {
    const r2Config = configService.get<StorageR2Config>('storage.r2');
    if (r2Config) {
      this.s3Client = new S3Client({
        region: 'auto',
        endpoint: r2Config.endpoint,
        credentials: {
          accessKeyId: r2Config.accessKeyId,
          secretAccessKey: r2Config.secretAccessKey,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
      this.bucket = r2Config.bucket;
      this.publicUrl = r2Config.publicUrl.replace(/\/+$/, '');
    }
  }

  private getClient(): {
    client: S3Client;
    bucket: string;
    publicUrl: string;
  } {
    if (!this.s3Client) {
      throw new ServiceUnavailableException('R2 storage is not configured');
    }
    return {
      client: this.s3Client,
      bucket: this.bucket,
      publicUrl: this.publicUrl,
    };
  }

  private resolveR2Target(
    logicalBucket: string,
    objectKey: string,
  ): { r2Bucket: string; r2Key: string } {
    const { bucket } = this.getClient();
    if (logicalBucket === 'resumes') {
      return {
        r2Bucket: bucket,
        r2Key: `resumes/${objectKey}`,
      };
    }
    if (logicalBucket === 'avatars') {
      return {
        r2Bucket: bucket,
        r2Key: `avatars/${objectKey}`,
      };
    }
    if (logicalBucket === 'resume-profiles') {
      return {
        r2Bucket: bucket,
        r2Key: `resume-profiles/${objectKey}`,
      };
    }
    if (logicalBucket === 'company-assets') {
      return {
        r2Bucket: bucket,
        r2Key: `company-assets/${objectKey}`,
      };
    }
    throw new BadRequestException(
      `Unsupported storage bucket: ${logicalBucket}`,
    );
  }

  async put(input: StoragePutInput): Promise<StoredObject> {
    const { client, publicUrl } = this.getClient();
    const target = this.resolveR2Target(input.bucket, input.objectKey);

    const hash = createHash('sha256');
    let byteCount = 0n;

    const countingStream = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        byteCount += BigInt(chunk.length);
        hash.update(chunk);
        callback(null, chunk);
      },
    });

    input.content.pipe(countingStream);

    try {
      const upload = new Upload({
        client,
        params: {
          Bucket: target.r2Bucket,
          Key: target.r2Key,
          Body: countingStream,
          ContentType: input.contentType,
        },
        queueSize: 1,
        partSize: 5 * 1024 * 1024,
        leavePartsOnError: false,
      });

      await upload.done();

      if (byteCount !== input.sizeBytes) {
        try {
          await client.send(
            new DeleteObjectCommand({
              Bucket: target.r2Bucket,
              Key: target.r2Key,
            }),
          );
        } catch {
          // Compensating delete attempt
        }
        throw new BadRequestException(
          `Storage size mismatch: expected ${input.sizeBytes.toString()} bytes, received ${byteCount.toString()} bytes`,
        );
      }

      const sha256 = hash.digest('hex');
      let url: string | undefined;

      if (input.bucket === 'avatars') {
        const encodedKey = input.objectKey
          .split('/')
          .map(encodeURIComponent)
          .join('/');
        url = `${publicUrl}/avatars/${encodedKey}`;
      }

      return {
        provider: this.code,
        bucket: input.bucket,
        objectKey: input.objectKey,
        sizeBytes: byteCount,
        contentType: input.contentType,
        sha256,
        url,
      };
    } catch (error) {
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: target.r2Bucket,
            Key: target.r2Key,
          }),
        );
      } catch {
        // Compensating delete attempt
      }
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(
        error instanceof Error
          ? error.message
          : 'Failed to upload file to R2 storage',
      );
    }
  }

  async get(reference: StorageObjectReference): Promise<StoredObjectStream> {
    const { client } = this.getClient();
    const target = this.resolveR2Target(reference.bucket, reference.objectKey);

    try {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: target.r2Bucket,
          Key: target.r2Key,
        }),
      );

      if (!response.Body || !(response.Body instanceof Readable)) {
        throw new ServiceUnavailableException(
          'Storage object body is unavailable',
        );
      }

      return {
        stream: response.Body as Readable,
        contentType:
          response.ContentType ??
          reference.contentType ??
          'application/octet-stream',
        sizeBytes:
          response.ContentLength !== undefined
            ? BigInt(response.ContentLength)
            : undefined,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      if (isNotFoundS3Error(error)) {
        throw new NotFoundException(
          `File object not found: ${reference.objectKey}`,
        );
      }
      throw new ServiceUnavailableException(
        'Failed to retrieve file from storage provider',
      );
    }
  }

  async exists(reference: StorageObjectReference): Promise<boolean> {
    const { client } = this.getClient();
    const target = this.resolveR2Target(reference.bucket, reference.objectKey);

    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: target.r2Bucket,
          Key: target.r2Key,
        }),
      );
      return true;
    } catch (error: unknown) {
      if (isNotFoundS3Error(error)) {
        return false;
      }
      throw new ServiceUnavailableException(
        'Failed to check object existence in storage provider',
      );
    }
  }

  async delete(reference: StorageObjectReference): Promise<void> {
    const { client } = this.getClient();
    const target = this.resolveR2Target(reference.bucket, reference.objectKey);

    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: target.r2Bucket,
          Key: target.r2Key,
        }),
      );
    } catch (error: unknown) {
      if (isNotFoundS3Error(error)) {
        return;
      }
      throw new ServiceUnavailableException(
        'Failed to delete object from storage provider',
      );
    }
  }
}
