import { describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from './infrastructure/database/prisma.service';
import { HealthController } from './health.controller';

function createController(queryRaw: jest.Mock) {
  return new HealthController({
    $queryRaw: queryRaw,
  } as unknown as PrismaService);
}

describe('HealthController', () => {
  it('keeps liveness independent from dependencies', () => {
    expect(createController(jest.fn()).check()).toEqual({ status: 'ok' });
  });

  it('reports readiness when the database responds', async () => {
    const controller = createController(
      jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    );
    await expect(controller.ready()).resolves.toEqual({
      status: 'ready',
      dependencies: { database: 'ok' },
    });
  });

  it('fails readiness when the database is unavailable', async () => {
    const controller = createController(
      jest.fn().mockRejectedValue(new Error('offline')),
    );
    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
