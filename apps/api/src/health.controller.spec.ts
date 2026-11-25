import { describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import type { AiInferenceService } from './infrastructure/ai/ai-inference.service';
import type { PrismaService } from './infrastructure/database/prisma.service';
import type { AsyncJobQueueService } from './infrastructure/queue/async-job-queue.service';
import { HealthController } from './health.controller';

function createController(
  queryRaw: jest.Mock,
  aiReady = jest.fn().mockResolvedValue(undefined),
  queueReady = jest.fn().mockResolvedValue(undefined),
) {
  return new HealthController(
    { $queryRaw: queryRaw } as unknown as PrismaService,
    { checkReady: aiReady } as unknown as AiInferenceService,
    { checkReady: queueReady } as unknown as AsyncJobQueueService,
  );
}

describe('HealthController', () => {
  it('keeps liveness independent from dependencies', () => {
    expect(createController(jest.fn()).check()).toEqual({ status: 'ok' });
  });

  it('reports readiness when database, AI and Valkey respond', async () => {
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

  it('fails readiness when the Valkey queue is unavailable', async () => {
    const controller = createController(
      jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      jest.fn().mockResolvedValue(undefined),
      jest.fn().mockRejectedValue(new Error('Valkey offline')),
    );
    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
