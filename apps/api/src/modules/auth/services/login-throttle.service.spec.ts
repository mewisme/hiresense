import { describe, expect, it, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import {
  LoginThrottleService,
  LoginThrottledException,
} from './login-throttle.service';

function service() {
  const values: Record<string, unknown> = {
    'queue.host': '127.0.0.1',
    'queue.port': 6379,
    'queue.database': 0,
    'queue.prefix': 'hiresense-test',
    'rateLimit.loginFailure.maxFailures': 10,
    'rateLimit.loginFailure.windowMs': 900000,
    'rateLimit.loginFailure.baseLockMs': 60000,
    'rateLimit.loginFailure.maxLockMs': 900000,
    'rateLimit.loginFailure.levelTtlMs': 86400000,
  };
  const config = {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing config: ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
  const sut = new LoginThrottleService(config);
  const redis = {
    pttl: jest.fn<(key: string) => Promise<number>>(async () => -2),
    eval: jest.fn<(...args: (string | number)[]) => Promise<number>>(
      async () => 0,
    ),
    del: jest.fn<(...keys: string[]) => Promise<number>>(async () => 1),
  };
  (sut as unknown as { redis: typeof redis }).redis = redis;
  return { sut, redis };
}

describe('LoginThrottleService', () => {
  it('keys every counter by a hash of the normalized identifier', async () => {
    const { sut, redis } = service();
    await sut.recordFailure(' Login:QA@Example.com ');
    await sut.recordFailure('login:qa@example.com');
    const [first, second] = redis.eval.mock.calls;
    expect(first!.slice(2, 5)).toEqual(second!.slice(2, 5));
    expect(first!.slice(2, 5).join()).not.toContain('example.com');
    expect(first!.slice(5)).toEqual([10, 900000, 60000, 900000, 86400000]);
  });

  it('refuses with the remaining lock as a whole-second Retry-After', async () => {
    const { sut, redis } = service();
    redis.pttl.mockResolvedValue(61_400);
    const error = await sut
      .assertNotLocked('login:qa@example.com')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LoginThrottledException);
    expect(error).toMatchObject({
      status: 429,
      retryAfterSeconds: 62,
      response: { code: 'AUTH_LOGIN_THROTTLED' },
    });
  });

  it('lets an unlocked identifier through', async () => {
    const { sut } = service();
    await expect(sut.assertNotLocked('login:a@b.co')).resolves.toBeUndefined();
  });

  it('fails open when Redis is unavailable', async () => {
    const { sut, redis } = service();
    redis.pttl.mockRejectedValue(new Error('down'));
    redis.eval.mockRejectedValue(new Error('down'));
    redis.del.mockRejectedValue(new Error('down'));
    await expect(sut.assertNotLocked('x')).resolves.toBeUndefined();
    await expect(sut.recordFailure('x')).resolves.toBeUndefined();
    await expect(sut.reset('x')).resolves.toBeUndefined();
  });

  it('clears failures, lock and level on reset', async () => {
    const { sut, redis } = service();
    await sut.reset('login:a@b.co');
    expect(redis.del.mock.calls[0]).toHaveLength(3);
  });
});
