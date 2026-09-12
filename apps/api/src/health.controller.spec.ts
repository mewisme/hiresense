import { describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import type { AiClientService } from './infrastructure/ai/ai-client.service';
import type { PrismaService } from './infrastructure/database/prisma.service';
import { HealthController } from './health.controller';

function createController(
  queryRaw: jest.Mock,
  checkReady = jest.fn().mockResolvedValue(undefined),
) {
  return new HealthController(
    { $queryRaw: queryRaw } as unknown as PrismaService,
    { checkReady } as unknown as AiClientService,
  );
}

describe('HealthController', () => {
  it('keeps liveness independent from dependencies', () => {
    expect(createController(jest.fn()).check()).toEqual({ status: 'ok' });
  });

  it('reports readiness when database and AI respond', async () => {
    const controller = createController(
      jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    );
    await expect(controller.ready()).resolves.toEqual({ status: 'ready' });
  });

  it('fails readiness when the database is unavailable', async () => {
    const controller = createController(
      jest.fn().mockRejectedValue(new Error('offline')),
    );
    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('fails readiness when the AI service is unavailable', async () => {
    const controller = createController(
      jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      jest.fn().mockRejectedValue(new Error('AI offline')),
    );
    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
