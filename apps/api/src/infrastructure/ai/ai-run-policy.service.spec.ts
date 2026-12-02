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

describe('AiRunPolicyService liveness', () => {
  const now = new Date('2026-09-12T12:00:00.000Z');

  it('anchors on the heartbeat before startedAt and createdAt', () => {
    const policy = createPolicy();
    const base = {
      status: 'PROCESSING',
      createdAt: new Date('2026-09-12T10:00:00.000Z'),
      startedAt: new Date('2026-09-12T10:01:00.000Z'),
    };
    expect(policy.isStale({ ...base, heartbeatAt: null }, now)).toBe(true);
    expect(policy.isStale(base, now)).toBe(true);
    expect(
      policy.isStale(
        { ...base, heartbeatAt: new Date('2026-09-12T11:59:00.000Z') },
        now,
      ),
    ).toBe(false);
    expect(
      policy.isStale(
        { ...base, heartbeatAt: new Date('2026-09-12T11:55:00.000Z') },
        now,
      ),
    ).toBe(true);
  });

  it('exposes the same threshold as a cutoff for mutation predicates', () => {
    expect(createPolicy(300_000).staleCutoff(now)).toEqual(
      new Date('2026-09-12T11:55:00.000Z'),
    );
  });

  it('beats a third of the stale window, within 1s..30s', () => {
    expect(createPolicy(300_000).heartbeatIntervalMs()).toBe(30_000);
    expect(createPolicy(60_000).heartbeatIntervalMs()).toBe(20_000);
    expect(createPolicy(1_500).heartbeatIntervalMs()).toBe(1_000);
  });
});
