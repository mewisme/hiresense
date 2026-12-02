import { describe, expect, it, jest } from '@jest/globals';
import {
  GoneException,
  NotFoundException,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import type { Response } from 'express';
import type { Prisma } from '../../generated/prisma/client';
import type { FileObjectsRepository } from '../files/repositories/file-objects.repository';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AccountController } from './account.controller';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { FileStorageService } from '../files/file-storage.service';
import type { UsersService } from '../users/users.service';
import { AccountService } from './account.service';
import type { RequestRecruiterAccessDto } from './dto/request-recruiter-access.dto';

const dto: RequestRecruiterAccessDto = {
  name: 'Acme Vietnam',
  description: 'Enterprise software company',
  websiteUrl: 'https://example.com',
  headquartersAddress: 'Ho Chi Minh City, Vietnam',
  companySizeMin: 50,
  companySizeMax: 100,
  industries: ['Software'],
};

function createService(
  pending: Record<string, unknown> | null = null,
  roles: string[] = [],
) {
  const findFirst = jest.fn(
    async ({ where }: { where: { status?: string } }) =>
      where.status === 'PENDING' && pending?.status === 'PENDING'
        ? pending
        : null,
  );
  const create = jest.fn(
    async ({ data }: { data: Record<string, unknown> }) => ({
      id: 10n,
      publicId: 'request-1',
      status: 'PENDING',
      createdAt: new Date('2026-09-14T00:00:00.000Z'),
      requestData: data.requestData,
    }),
  );
  const update = jest.fn(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...pending,
      id: 10n,
      publicId: 'request-1',
      status: 'PENDING',
      createdAt: new Date('2026-09-14T00:00:00.000Z'),
      requestData: data.requestData,
    }),
  );
  const findUser = jest.fn(async () => ({
    id: 1n,
    publicId: 'user-1',
    userRoles: roles.map((code) => ({ role: { code } })),
  }));
  const tx = {
    $queryRaw: jest.fn(async () => [{ id: 1n }]),
    user: { findUnique: findUser },
    roleRequest: { findFirst, create, update },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
    roleRequest: { findFirst, create, update },
  } as unknown as PrismaService;
  const usersService = {
    findById: jest.fn(async () => ({
      publicId: 'user-1',
      userRoles: roles.map((code) => ({ role: { code } })),
    })),
  } as unknown as UsersService;
  const realtime = {
    userChanged: jest.fn(
      async (_userId: string, _resource: string) => undefined,
    ),
    adminChanged: jest.fn(async (_stream: string) => undefined),
  };
  const service = new AccountService(
    prisma,
    usersService,
    {} as FileStorageService,
    {} as FileObjectsRepository,
    realtime as unknown as DomainRealtimePublisher,
  );
  return { service, findFirst, create, update, realtime, prisma };
}

describe('AccountService recruiter requests', () => {
  it('stores the complete company snapshot on a new request', async () => {
    const { service, create, realtime } = createService();
    const result = await service.requestRecruiter(1n, dto);

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 1n,
        roleCode: 'RECRUITER',
        requestData: { company: dto },
      },
    });
    expect(result.company).toEqual(dto);
    expect(realtime.userChanged).toHaveBeenCalledWith('user-1', 'account');
    expect(realtime.adminChanged).toHaveBeenCalledWith('recruiter-requests');
  });

  it('updates a legacy pending request with the submitted company snapshot', async () => {
    const pending = {
      id: 10n,
      publicId: 'request-1',
      status: 'PENDING',
      createdAt: new Date('2026-09-14T00:00:00.000Z'),
      requestData: {},
    };
    const { service, create, update, realtime } = createService(pending);
    const result = await service.requestRecruiter(1n, dto);

    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: 10n },
      data: {
        requestData: { company: dto },
        revision: { increment: 1 },
        updatedAt: expect.any(Date),
      },
    });
    expect(result.company).toEqual(dto);
    // A changed pending request is still a visible change.
    expect(realtime.userChanged).toHaveBeenCalledWith('user-1', 'account');
    expect(realtime.adminChanged).toHaveBeenCalledWith('recruiter-requests');
  });

  it('creates a new pending request after a rejected request', async () => {
    const rejected = {
      id: 9n,
      publicId: 'request-old',
      status: 'REJECTED',
      createdAt: new Date('2026-09-13T00:00:00.000Z'),
      requestData: { company: dto },
    };
    const { service, create, update } = createService(rejected);
    await service.requestRecruiter(1n, dto);

    expect(update).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 1n,
        roleCode: 'RECRUITER',
        requestData: { company: dto },
      },
    });
  });
});

describe('AccountService workspaces', () => {
  it.each([
    [['ADMIN'], ['candidate', 'recruiter', 'admin']],
    [['RECRUITER'], ['candidate', 'recruiter']],
    [['CANDIDATE'], ['candidate']],
  ])(
    'exposes capability without changing assigned roles %j',
    async (roles, workspaces) => {
      const { service } = createService(null, roles);
      expect(await service.get(1n)).toEqual(
        expect.objectContaining({ roles, workspaces }),
      );
    },
  );
});

describe('AccountService inherited recruiter access', () => {
  it.each(['ADMIN', 'RECRUITER'])(
    'rejects a redundant request from %s',
    async (role) => {
      const { service, create, update, findFirst, realtime } = createService(
        null,
        [role],
      );
      await expect(service.requestRecruiter(1n, dto)).rejects.toThrow(
        'Account is already a recruiter',
      );
      expect(realtime.userChanged).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(findFirst).not.toHaveBeenCalled();
    },
  );
});

describe('AccountService realtime hints', () => {
  it('publishes nothing when the request transaction rolls back', async () => {
    const { service, prisma, realtime } = createService();
    jest
      .mocked(prisma.$transaction)
      .mockRejectedValueOnce(new Error('rollback'));
    await expect(service.requestRecruiter(1n, dto)).rejects.toThrow('rollback');
    expect(realtime.userChanged).not.toHaveBeenCalled();
    expect(realtime.adminChanged).not.toHaveBeenCalled();
  });
});

const PNG_AVATAR = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG_AVATAR = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);
const WEBP_AVATAR = Buffer.from(
  'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==',
  'base64',
);

function createAvatarService() {
  const tx = {} as Prisma.TransactionClient;
  const users = {
    findById: jest.fn<UsersService['findById']>(),
    lockAvatarOwnerById: jest.fn<UsersService['lockAvatarOwnerById']>(),
    updateAvatar: jest.fn<UsersService['updateAvatar']>(),
  };
  users.findById.mockResolvedValue({
    id: 1n,
    publicId: 'AvatarUser01',
    avatarFileObjectId: 10n,
  } as never);
  users.lockAvatarOwnerById.mockResolvedValue({
    id: 1n,
    avatarFileObjectId: 20n,
  });
  users.updateAvatar.mockResolvedValue({} as never);
  const storage = {
    store: jest.fn<FileStorageService['store']>(),
    delete: jest.fn<FileStorageService['delete']>(),
    open: jest.fn<FileStorageService['open']>(),
  };
  storage.store.mockResolvedValue({
    fileObject: { id: 30n },
    url: null,
  } as never);
  storage.delete.mockResolvedValue(undefined);
  const files = {
    findActiveById: jest.fn<FileObjectsRepository['findActiveById']>(),
  };
  files.findActiveById.mockResolvedValue({
    id: 10n,
    uploadedByUserId: 1n,
    bucket: 'avatars',
    status: 'ACTIVE',
  } as never);
  const transaction = jest.fn(
    async (callback: (client: Prisma.TransactionClient) => unknown) =>
      callback(tx),
  );
  const service = new AccountService(
    { $transaction: transaction } as unknown as PrismaService,
    users as unknown as UsersService,
    storage as unknown as FileStorageService,
    files as unknown as FileObjectsRepository,
  );
  const file = {
    mimetype: 'image/png',
    originalname: 'avatar.png',
    size: PNG_AVATAR.length,
    buffer: PNG_AVATAR,
  } as Express.Multer.File;
  return { service, users, storage, files, tx, transaction, file };
}

describe('AccountService avatar replacement', () => {
  it('persists a revision URL without requiring a CDN URL and cleans the actual displaced file', async () => {
    const { service, users, storage, tx, file } = createAvatarService();
    const result = await service.uploadAvatar(1n, file);
    expect(result.avatarUrl).toMatch(
      /^\/api\/account\/avatar\?v=[0-9a-f-]{36}$/,
    );
    const revision = new URL(
      result.avatarUrl,
      'https://example.invalid',
    ).searchParams.get('v');
    expect(storage.store).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: 'avatars',
        objectKey: `AvatarUser01/${revision}.png`,
        mimeType: 'image/png',
        uploadedByUserId: 1n,
        sizeBytes: BigInt(PNG_AVATAR.length),
      }),
    );
    expect(users.lockAvatarOwnerById).toHaveBeenCalledWith(1n, tx);
    expect(users.updateAvatar).toHaveBeenCalledWith(
      1n,
      30n,
      result.avatarUrl,
      tx,
    );
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(20n);
    expect(storage.delete).not.toHaveBeenCalledWith(10n);
  });

  it('compensates a failed pointer update and preserves the original error even if cleanup fails', async () => {
    const { service, users, storage, file } = createAvatarService();
    const failure = new Error('transaction update failed');
    users.updateAvatar.mockRejectedValue(failure);
    storage.delete.mockRejectedValue(new Error('storage cleanup failed'));
    await expect(service.uploadAvatar(1n, file)).rejects.toBe(failure);
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(30n);
  });

  it('compensates a user deleted while upload was in progress', async () => {
    const { service, users, storage, file } = createAvatarService();
    users.lockAvatarOwnerById.mockResolvedValue(null);
    await expect(service.uploadAvatar(1n, file)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(users.updateAvatar).not.toHaveBeenCalled();
    expect(storage.delete).toHaveBeenCalledWith(30n);
  });

  it('does not undo a committed replacement when displaced cleanup fails', async () => {
    const { service, storage, file } = createAvatarService();
    storage.delete.mockRejectedValue(new Error('old object unavailable'));
    await expect(service.uploadAvatar(1n, file)).resolves.toEqual({
      avatarUrl: expect.any(String),
    });
    expect(storage.delete).toHaveBeenCalledWith(20n);
    expect(storage.delete).not.toHaveBeenCalledWith(30n);
  });

  it('uses each serialized swap result for concurrent replacement cleanup', async () => {
    const { service, users, storage, transaction, file, tx } =
      createAvatarService();
    let pointer = 10n;
    let chain = Promise.resolve<unknown>(undefined);
    transaction.mockImplementation((callback) => {
      const execution = chain.then(() => callback(tx));
      chain = execution;
      return execution;
    });
    users.lockAvatarOwnerById.mockImplementation(async () => ({
      id: 1n,
      avatarFileObjectId: pointer,
    }));
    users.updateAvatar.mockImplementation(async (_userId, fileId) => {
      pointer = fileId;
      return {} as never;
    });
    storage.store.mockResolvedValueOnce({
      fileObject: { id: 30n },
      url: 'https://expired.invalid/one',
    } as never);
    storage.store.mockResolvedValueOnce({
      fileObject: { id: 40n },
      url: null,
    } as never);
    const [first, second] = await Promise.all([
      service.uploadAvatar(1n, file),
      service.uploadAvatar(1n, file),
    ]);
    expect(first.avatarUrl).not.toBe(second.avatarUrl);
    expect(pointer).toBe(40n);
    expect(storage.delete.mock.calls.map(([id]) => id)).toEqual([10n, 30n]);
    expect(storage.delete).not.toHaveBeenCalledWith(40n);
  });

  it.each([
    { mimetype: 'application/pdf', size: PNG_AVATAR.length },
    { mimetype: 'image/png', size: 0 },
    { mimetype: 'image/png', size: 10 * 1024 * 1024 + 1 },
    { mimetype: 'image/jpeg' },
    { mimetype: 'image/webp' },
    { size: PNG_AVATAR.length + 1 },
    { buffer: PNG_AVATAR.subarray(0, 4), size: 4 },
    { buffer: Buffer.from('test'), size: 4 },
  ])('rejects invalid uploads before storage: %j', async (invalid) => {
    const { service, storage, file, transaction } = createAvatarService();
    await expect(
      service.uploadAvatar(1n, { ...file, ...invalid }),
    ).rejects.toThrow();
    expect(storage.store).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['image/jpeg', JPEG_AVATAR, 'jpg'],
    ['image/png', PNG_AVATAR, 'png'],
    ['image/webp', WEBP_AVATAR, 'webp'],
  ])('accepts a genuine %s image', async (mimetype, buffer, extension) => {
    const { service, storage, file } = createAvatarService();
    await service.uploadAvatar(1n, {
      ...file,
      mimetype,
      buffer,
      size: buffer.length,
    });
    expect(storage.store).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: mimetype,
        sizeBytes: BigInt(buffer.length),
        objectKey: expect.stringMatching(new RegExp(`\\.${extension}$`)),
      }),
    );
  });
});

describe('AccountService avatar reads', () => {
  it('opens the current owned object through provider-aware storage, not its persisted CDN URL', async () => {
    const { service, users, storage } = createAvatarService();
    users.findById.mockResolvedValue({
      id: 1n,
      avatarFileObjectId: 10n,
      avatarUrl: 'https://expired.invalid/signed',
    } as never);
    const opened = {
      stream: Readable.from('png'),
      contentType: 'image/png',
      sizeBytes: 3n,
    };
    storage.open.mockResolvedValue(opened as never);
    await expect(service.openAvatar(1n)).resolves.toBe(opened);
    expect(storage.open).toHaveBeenCalledWith(10n);
  });

  it('returns not found without a current avatar pointer', async () => {
    const { service, users, files, storage } = createAvatarService();
    users.findById.mockResolvedValue({
      id: 1n,
      avatarFileObjectId: null,
    } as never);
    await expect(service.openAvatar(1n)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(files.findActiveById).not.toHaveBeenCalled();
    expect(storage.open).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { id: 10n, uploadedByUserId: 2n, bucket: 'avatars' },
    { id: 10n, uploadedByUserId: 1n, bucket: 'resumes' },
  ])(
    'rejects inactive, missing, or foreign objects before opening storage: %j',
    async (fileObject) => {
      const { service, files, storage } = createAvatarService();
      files.findActiveById.mockResolvedValue(fileObject as never);
      await expect(service.openAvatar(1n)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(files.findActiveById).toHaveBeenCalledWith(10n);
      expect(storage.open).not.toHaveBeenCalled();
    },
  );

  it.each([new GoneException(), new ServiceUnavailableException()])(
    'preserves provider status %s',
    async (error) => {
      const { service, storage } = createAvatarService();
      storage.open.mockRejectedValue(error);
      await expect(service.openAvatar(1n)).rejects.toBe(error);
    },
  );

  it('streams MIME and bytes with private inline response headers', async () => {
    const openAvatar = jest.fn<AccountService['openAvatar']>();
    const bytes = Buffer.from([137, 80, 78, 71]);
    openAvatar.mockResolvedValue({
      stream: Readable.from(bytes),
      contentType: 'image/png',
      sizeBytes: 4n,
    } as never);
    const controller = new AccountController({
      openAvatar,
    } as unknown as AccountService);
    const setHeader = jest.fn();
    const response = { setHeader } as unknown as Response;
    const result = await controller.openAvatar(
      { id: 1n } as AuthenticatedUser,
      response,
    );
    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getHeaders()).toEqual({
      type: 'image/png',
      disposition: undefined,
      length: 4,
    });
    const chunks: Buffer[] = [];
    for await (const chunk of result.getStream())
      chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(bytes);
    expect(setHeader).toHaveBeenCalledWith('Content-Disposition', 'inline');
    expect(setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store',
    );
    expect(setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(openAvatar).toHaveBeenCalledWith(1n);
  });
});
