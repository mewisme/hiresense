import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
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

function createService(pending: Record<string, unknown> | null = null) {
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
  const prisma = {
    roleRequest: { findFirst, create, update },
  } as unknown as PrismaService;
  const usersService = {
    findById: jest.fn(async () => ({ publicId: 'user-1', userRoles: [] })),
  } as unknown as UsersService;
  const service = new AccountService(
    prisma,
    usersService,
    {} as FileStorageService,
  );
  return { service, findFirst, create, update };
}

describe('AccountService recruiter requests', () => {
  it('stores the complete company snapshot on a new request', async () => {
    const { service, create } = createService();
    const result = await service.requestRecruiter(1n, dto);

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 1n,
        roleCode: 'RECRUITER',
        requestData: { company: dto },
      },
    });
    expect(result.company).toEqual(dto);
  });

  it('updates a legacy pending request with the submitted company snapshot', async () => {
    const pending = {
      id: 10n,
      publicId: 'request-1',
      status: 'PENDING',
      createdAt: new Date('2026-09-14T00:00:00.000Z'),
      requestData: {},
    };
    const { service, create, update } = createService(pending);
    const result = await service.requestRecruiter(1n, dto);

    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: 10n },
      data: { requestData: { company: dto }, updatedAt: expect.any(Date) },
    });
    expect(result.company).toEqual(dto);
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
