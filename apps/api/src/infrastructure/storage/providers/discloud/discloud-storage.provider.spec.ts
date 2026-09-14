import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import { DiscordAttachmentUrlCacheService } from './discord/discord-attachment-url-cache.service';
import { DiscordClient } from './discord/discord.client';
import { DisCloudStorageProvider } from './discloud-storage.provider';
import { DiscordChunksRepository } from './repositories/discord-chunks.repository';
import { DiscordFilePartsRepository } from './repositories/discord-file-parts.repository';

interface MockChunk {
  id: string;
  channelId: string;
  sha256: string;
  sizeBytes: bigint;
  status: string;
  messageId: string | null;
  attachmentId: string | null;
  attachmentFilename: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

function hash(content: Buffer) {
  return createHash('sha256').update(content).digest('hex');
}

function chunk(content: Buffer, overrides: Partial<MockChunk> = {}): MockChunk {
  return {
    id: 'chunk-1',
    channelId: 'channel-1',
    sha256: hash(content),
    sizeBytes: BigInt(content.length),
    status: 'ACTIVE',
    messageId: 'message-1',
    attachmentId: 'attachment-1',
    attachmentFilename: 'chunk.bin',
    createdAt: new Date('2026-09-14T00:00:00Z'),
    updatedAt: new Date('2026-09-14T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function createProvider() {
  const values: Record<string, unknown> = {
    'storage.discloud.channelId': 'channel-1',
    'storage.discloud.chunkSizeBytes': 3,
    'storage.discloud.uploadWorkers': 2,
  };
  const config = {
    getOrThrow: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  const cacheGet = jest
    .fn<(messageId: string, attachmentId: string) => Promise<string | null>>()
    .mockResolvedValue(null);
  const cacheSet = jest
    .fn<
      (messageId: string, attachmentId: string, url: string) => Promise<void>
    >()
    .mockResolvedValue(undefined);
  const cacheDelete = jest
    .fn<(messageId: string, attachmentId: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const attachmentUrlCache = {
    get: cacheGet,
    set: cacheSet,
    delete: cacheDelete,
  } as unknown as DiscordAttachmentUrlCacheService;
  const uploadChunk = jest.fn<
    (
      filename: string,
      content: Buffer,
      contentType?: string,
    ) => Promise<{
      messageId: string;
      attachmentId: string;
      filename: string;
      url: string;
    }>
  >();
  const getAttachmentUrl =
    jest.fn<(messageId: string, attachmentId: string) => Promise<string>>();
  const deleteMessage = jest.fn<(messageId: string) => Promise<void>>();
  const discordClient = {
    uploadChunk,
    getAttachmentUrl,
    deleteMessage,
  } as unknown as DiscordClient;
  const createUploading = jest.fn(
    async (input: { channelId: string; sha256: string; sizeBytes: bigint }) =>
      chunk(Buffer.alloc(Number(input.sizeBytes)), {
        id: `chunk-${createUploading.mock.calls.length}`,
        channelId: input.channelId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        status: 'UPLOADING',
        messageId: null,
        attachmentId: null,
        attachmentFilename: null,
      }),
  );
  const markActive = jest.fn(
    async (
      id: string,
      input: {
        messageId: string;
        attachmentId: string;
        attachmentFilename: string;
      },
    ) =>
      chunk(Buffer.alloc(0), {
        id,
        status: 'ACTIVE',
        messageId: input.messageId,
        attachmentId: input.attachmentId,
        attachmentFilename: input.attachmentFilename,
      }),
  );
  const markFailed = jest.fn(async (id: string) =>
    chunk(Buffer.alloc(0), { id, status: 'FAILED' }),
  );
  const markMissing = jest.fn(async (id: string) =>
    chunk(Buffer.alloc(0), { id, status: 'MISSING' }),
  );
  const markDeleted = jest.fn(async (id: string) =>
    chunk(Buffer.alloc(0), { id, status: 'DELETED', deletedAt: new Date() }),
  );
  const chunksRepository = {
    createUploading,
    markActive,
    markFailed,
    markMissing,
    markDeleted,
  } as unknown as DiscordChunksRepository;
  const existsForFileObject = jest
    .fn<(fileObjectId: string) => Promise<boolean>>()
    .mockResolvedValue(false);
  const createPart = jest.fn(async () => undefined);
  const findByFileObjectId = jest
    .fn<
      (
        fileObjectId: string,
      ) => Promise<Array<{ ordinal: number; chunk: MockChunk }>>
    >()
    .mockResolvedValue([]);
  const countByChunkId = jest
    .fn<(chunkId: string) => Promise<number>>()
    .mockResolvedValue(1);
  const deleteByFileObjectId = jest.fn(async () => undefined);
  const partsRepository = {
    existsForFileObject,
    create: createPart,
    findByFileObjectId,
    countByChunkId,
    deleteByFileObjectId,
  } as unknown as DiscordFilePartsRepository;
  const provider = new DisCloudStorageProvider(
    config,
    attachmentUrlCache,
    discordClient,
    chunksRepository,
    partsRepository,
  );
  return {
    provider,
    mocks: {
      cacheGet,
      cacheSet,
      cacheDelete,
      uploadChunk,
      getAttachmentUrl,
      deleteMessage,
      createUploading,
      markActive,
      markFailed,
      markMissing,
      markDeleted,
      existsForFileObject,
      createPart,
      findByFileObjectId,
      countByChunkId,
      deleteByFileObjectId,
    },
  };
}

async function readStream(stream: NodeJS.ReadableStream) {
  const buffers: Buffer[] = [];
  for await (const value of stream)
    buffers.push(Buffer.isBuffer(value) ? value : Buffer.from(value));
  return Buffer.concat(buffers);
}

describe('DisCloudStorageProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uploads identical files as separate Discord messages', async () => {
    const { provider, mocks } = createProvider();
    let uploadNo = 0;
    mocks.uploadChunk.mockImplementation(async (filename) => {
      uploadNo += 1;
      return {
        messageId: `message-${uploadNo}`,
        attachmentId: `attachment-${uploadNo}`,
        filename,
        url: `https://cdn.test/${uploadNo}`,
      };
    });

    for (const fileObjectId of ['1', '2'])
      await provider.put({
        fileObjectId,
        bucket: 'resumes',
        objectKey: `users/u/${fileObjectId}.pdf`,
        content: Readable.from([Buffer.from('ab')]),
        contentType: 'application/pdf',
        sizeBytes: 2n,
      });

    expect(mocks.createUploading).toHaveBeenCalledTimes(2);
    expect(mocks.uploadChunk).toHaveBeenCalledTimes(2);
    expect(mocks.markActive).toHaveBeenNthCalledWith(
      1,
      'chunk-1',
      expect.objectContaining({ messageId: 'message-1' }),
    );
    expect(mocks.markActive).toHaveBeenNthCalledWith(
      2,
      'chunk-2',
      expect.objectContaining({ messageId: 'message-2' }),
    );
  });

  it('uploads identical chunks separately instead of deduplicating by hash', async () => {
    const { provider, mocks } = createProvider();
    let uploadNo = 0;
    mocks.uploadChunk.mockImplementation(async (filename) => {
      uploadNo += 1;
      return {
        messageId: `message-${uploadNo}`,
        attachmentId: `attachment-${uploadNo}`,
        filename,
        url: `https://cdn.test/${uploadNo}`,
      };
    });

    await provider.put({
      fileObjectId: '1',
      bucket: 'resumes',
      objectKey: 'users/u/test.pdf',
      content: Readable.from([Buffer.from('abcabc')]),
      contentType: 'application/pdf',
      sizeBytes: 6n,
    });

    expect(mocks.createUploading).toHaveBeenCalledTimes(2);
    expect(mocks.uploadChunk).toHaveBeenCalledTimes(2);
    expect(mocks.createPart).toHaveBeenCalledTimes(2);
  });

  it('caches the upload response URL without persisting it in chunk metadata', async () => {
    const { provider, mocks } = createProvider();
    mocks.uploadChunk.mockResolvedValue({
      messageId: 'message-1',
      attachmentId: 'attachment-1',
      filename: 'resume.pdf',
      url: 'https://cdn.test/resume.pdf?ex=ffffffff',
    });

    await provider.put({
      fileObjectId: '1',
      bucket: 'resumes',
      objectKey: 'users/u/resume.pdf',
      content: Readable.from([Buffer.from('ab')]),
      contentType: 'application/pdf',
      sizeBytes: 2n,
    });

    expect(mocks.cacheSet).toHaveBeenCalledWith(
      'message-1',
      'attachment-1',
      'https://cdn.test/resume.pdf?ex=ffffffff',
    );
    expect(mocks.markActive).toHaveBeenCalledWith('chunk-1', {
      messageId: 'message-1',
      attachmentId: 'attachment-1',
      attachmentFilename: 'resume.pdf',
    });
  });

  it('uses cached attachment URL without reading the Discord message', async () => {
    const { provider, mocks } = createProvider();
    const content = Buffer.from('abc');
    mocks.findByFileObjectId.mockResolvedValue([
      { ordinal: 0, chunk: chunk(content) },
    ]);
    mocks.cacheGet.mockResolvedValue('https://cdn.test/cached');
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(Uint8Array.from(content), { status: 200 }),
      );

    const stored = await provider.get({
      fileObjectId: '1',
      provider: 'DISCLOUD',
      bucket: 'resumes',
      objectKey: 'resume.pdf',
      contentType: 'application/pdf',
    });

    expect(await readStream(stored.stream)).toEqual(content);
    expect(mocks.getAttachmentUrl).not.toHaveBeenCalled();
  });

  it('resolves and caches attachment URL on cache miss', async () => {
    const { provider, mocks } = createProvider();
    const content = Buffer.from('abc');
    mocks.findByFileObjectId.mockResolvedValue([
      { ordinal: 0, chunk: chunk(content) },
    ]);
    mocks.getAttachmentUrl.mockResolvedValue('https://cdn.test/fresh');
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(Uint8Array.from(content), { status: 200 }),
      );

    const stored = await provider.get({
      fileObjectId: '1',
      provider: 'DISCLOUD',
      bucket: 'resumes',
      objectKey: 'resume.pdf',
      contentType: 'application/pdf',
    });

    expect(await readStream(stored.stream)).toEqual(content);
    expect(mocks.getAttachmentUrl).toHaveBeenCalledWith(
      'message-1',
      'attachment-1',
    );
    expect(mocks.cacheSet).toHaveBeenCalledWith(
      'message-1',
      'attachment-1',
      'https://cdn.test/fresh',
    );
  });

  it('refreshes an expired cached URL and retries the download once', async () => {
    const { provider, mocks } = createProvider();
    const content = Buffer.from('abc');
    mocks.findByFileObjectId.mockResolvedValue([
      { ordinal: 0, chunk: chunk(content) },
    ]);
    mocks.cacheGet.mockResolvedValue('https://cdn.test/expired');
    mocks.getAttachmentUrl.mockResolvedValue('https://cdn.test/fresh');
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('expired', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(Uint8Array.from(content), { status: 200 }),
      );

    const stored = await provider.get({
      fileObjectId: '1',
      provider: 'DISCLOUD',
      bucket: 'resumes',
      objectKey: 'resume.pdf',
      contentType: 'application/pdf',
    });

    expect(await readStream(stored.stream)).toEqual(content);
    expect(mocks.cacheDelete).toHaveBeenCalledWith('message-1', 'attachment-1');
    expect(mocks.getAttachmentUrl).toHaveBeenCalledWith(
      'message-1',
      'attachment-1',
    );
    expect(mocks.cacheSet).toHaveBeenCalledWith(
      'message-1',
      'attachment-1',
      'https://cdn.test/fresh',
    );
  });

  it('verifies downloaded chunk SHA-256', async () => {
    const { provider, mocks } = createProvider();
    mocks.findByFileObjectId.mockResolvedValue([
      { ordinal: 0, chunk: chunk(Buffer.from('expected')) },
    ]);
    mocks.cacheGet.mockResolvedValue('https://cdn.test/chunk');
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(Uint8Array.from(Buffer.from('corrupted')), {
        status: 200,
      }),
    );

    const stored = await provider.get({
      fileObjectId: '1',
      provider: 'DISCLOUD',
      bucket: 'resumes',
      objectKey: 'resume.pdf',
      contentType: 'application/pdf',
    });

    await expect(readStream(stored.stream)).rejects.toThrow(
      'Discord chunk integrity check failed',
    );
  });

  it('marks chunk failed when Discord upload fails', async () => {
    const { provider, mocks } = createProvider();
    mocks.uploadChunk.mockRejectedValue(new Error('Discord upload failed'));

    await expect(
      provider.put({
        fileObjectId: '1',
        bucket: 'resumes',
        objectKey: 'resume.pdf',
        content: Readable.from([Buffer.from('ab')]),
        contentType: 'application/pdf',
        sizeBytes: 2n,
      }),
    ).rejects.toThrow('Discord upload failed');
    expect(mocks.markFailed).toHaveBeenCalledWith('chunk-1');
  });

  it('rejects a declared size mismatch', async () => {
    const { provider, mocks } = createProvider();
    mocks.uploadChunk.mockResolvedValue({
      messageId: 'message-1',
      attachmentId: 'attachment-1',
      filename: 'chunk.bin',
      url: 'https://cdn.test/chunk',
    });

    await expect(
      provider.put({
        fileObjectId: '1',
        bucket: 'resumes',
        objectKey: 'resume.pdf',
        content: Readable.from([Buffer.from('abc')]),
        contentType: 'application/pdf',
        sizeBytes: 100n,
      }),
    ).rejects.toThrow('Storage input size mismatch');
  });

  it('keeps legacy shared Discord message until last file reference is deleted', async () => {
    const { provider, mocks } = createProvider();
    mocks.findByFileObjectId.mockResolvedValue([
      { ordinal: 0, chunk: chunk(Buffer.from('abc')) },
    ]);
    mocks.countByChunkId.mockResolvedValue(2);

    await provider.delete({
      fileObjectId: '1',
      provider: 'DISCLOUD',
      bucket: 'resumes',
      objectKey: 'resume.pdf',
      contentType: 'application/pdf',
    });

    expect(mocks.deleteMessage).not.toHaveBeenCalled();
    expect(mocks.markDeleted).not.toHaveBeenCalled();
    expect(mocks.deleteByFileObjectId).toHaveBeenCalledWith('1');
  });
});
