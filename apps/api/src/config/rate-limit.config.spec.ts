import { afterEach, describe, expect, it } from '@jest/globals';
import { rateLimitConfig, resolveRateLimitTracker } from './rate-limit.config';

const ORIGINAL_LIMIT = process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX;
const ORIGINAL_TTL = process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS;

afterEach(() => {
  if (ORIGINAL_LIMIT === undefined)
    delete process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX;
  else process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX = ORIGINAL_LIMIT;
  if (ORIGINAL_TTL === undefined)
    delete process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS;
  else process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS = ORIGINAL_TTL;
});

describe('rateLimitConfig', () => {
  it('uses safe defaults for expensive operations', () => {
    delete process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX;
    delete process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS;
    expect(rateLimitConfig().rateLimit.expensive).toEqual({
      limit: 10,
      ttlMs: 60000,
    });
  });

  it('caps email verification delivery below the Resend free daily quota', () => {
    expect(rateLimitConfig().rateLimit.emailVerification).toEqual({
      cooldownMs: 60000,
      emailHourlyLimit: 5,
      emailDailyLimit: 10,
      ipHourlyLimit: 10,
      globalDailyLimit: 80,
    });
  });

  it('supports deployment overrides', () => {
    process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX = '7';
    process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS = '30000';
    expect(rateLimitConfig().rateLimit.expensive).toEqual({
      limit: 7,
      ttlMs: 30000,
    });
  });
});

describe('resolveRateLimitTracker', () => {
  it('tracks authenticated requests by public user id', () => {
    expect(
      resolveRateLimitTracker({
        user: { publicId: 'AbCdEf123_-x' },
        ip: '127.0.0.1',
      }),
    ).toBe('user:AbCdEf123_-x');
  });

  it('falls back to request ip before authentication is available', () => {
    expect(resolveRateLimitTracker({ ip: '203.0.113.10' })).toBe(
      'ip:203.0.113.10',
    );
  });

  it('uses a stable fallback when no tracker is available', () => {
    expect(resolveRateLimitTracker({})).toBe('ip:unknown');
  });
});
