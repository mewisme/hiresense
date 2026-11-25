import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { FileStorageService } from '../files/file-storage.service';
import { ResumeProfileSweeperService } from './resume-profile-sweeper.service';

function createService() {
  const findMany = jest.fn<(args: unknown) => Promise<Array<{ id: bigint }>>>();
  const remove = jest.fn<FileStorageService['delete']>(async () => undefined);
  const service = new ResumeProfileSweeperService(
    { fileObject: { findMany } } as unknown as PrismaService,
    { delete: remove } as unknown as FileStorageService,
  );
  return { service, findMany, remove };
}

describe('ResumeProfileSweeperService', () => {
  it('selects only old unreferenced resume-profile objects', async () => {
    const { service, findMany } = createService();
    findMany.mockResolvedValue([]);
    const now = new Date('2026-11-16T12:00:00.000Z');
    await service.sweep(now);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        bucket: 'resume-profiles',
        status: { in: ['ACTIVE', 'FAILED', 'UPLOADING'] },
        createdAt: { lt: new Date('2026-11-16T11:00:00.000Z') },
        resumeProfileFiles: { none: {} },
        resumeProfileCorrections: { none: {} },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
  });

  it('deletes every orphan and continues after a failure', async () => {
    const { service, findMany, remove } = createService();
    findMany.mockResolvedValue([{ id: 1n }, { id: 2n }, { id: 3n }]);
    remove.mockRejectedValueOnce(new Error('boom'));
    await expect(service.sweep()).resolves.toBe(2);
    expect(remove.mock.calls.map(([id]) => id)).toEqual([1n, 2n, 3n]);
  });
});
