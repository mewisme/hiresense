import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { AiRunPolicyService } from './ai-run-policy.service';

function createPolicy(staleRunAfterMs = 300_000) {
  return new AiRunPolicyService({
    getOrThrow: jest.fn(() => staleRunAfterMs),
  } as unknown as ConfigService);
}

describe('AiRunPolicyService', () => {
  const now = new Date('2026-09-12T12:00:00.000Z');

  it('keeps a recent pending run reusable', () => {
    expect(
      createPolicy().isStale(
        {
          status: 'PENDING',
          createdAt: new Date('2026-09-12T11:56:00.001Z'),
          startedAt: null,
        },
        now,
      ),
    ).toBe(false);
  });

  it('recovers a pending run at the threshold', () => {
    expect(
      createPolicy().isStale(
        {
          status: 'PENDING',
          createdAt: new Date('2026-09-12T11:55:00.000Z'),
          startedAt: null,
        },
        now,
      ),
    ).toBe(true);
  });

  it('uses startedAt for a processing run', () => {
    expect(
      createPolicy().isStale(
        {
          status: 'PROCESSING',
          createdAt: new Date('2026-09-12T11:00:00.000Z'),
          startedAt: new Date('2026-09-12T11:59:00.000Z'),
        },
        now,
      ),
    ).toBe(false);
  });

  it('never treats completed runs as stale', () => {
    expect(
      createPolicy(1).isStale(
        {
          status: 'SUCCEEDED',
          createdAt: new Date('2026-09-12T11:00:00.000Z'),
          startedAt: new Date('2026-09-12T11:00:00.000Z'),
        },
        now,
      ),
    ).toBe(false);
  });

  it('rejects an invalid stale-run threshold', () => {
    expect(() => createPolicy(0)).toThrow(
      'ai.staleRunAfterMs must be a positive finite number',
    );
  });
});
