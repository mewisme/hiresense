import { describe, expect, it, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { EmailVerificationRateLimitService } from './email-verification-rate-limit.service';

function configService() {
  const values: Record<string, unknown> = {
    'queue.host': '127.0.0.1',
    'queue.port': 6379,
    'queue.database': 0,
    'queue.prefix': 'hiresense-test',
    'rateLimit.emailVerification.cooldownMs': 60000,
    'rateLimit.emailVerification.emailHourlyLimit': 5,
    'rateLimit.emailVerification.emailDailyLimit': 10,
    'rateLimit.emailVerification.ipHourlyLimit': 10,
    'rateLimit.emailVerification.globalDailyLimit': 80,
  };
  return {
    get: jest.fn((key: string) => values[key]),
    getOrThrow: jest.fn((key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Missing config: ${key}`);
      return value;
    }),
  } as unknown as ConfigService;
}

describe('EmailVerificationRateLimitService', () => {
  it('uses hashed identifiers and all verification delivery limits atomically', async () => {
    const service = new EmailVerificationRateLimitService(configService());
    const evalMock = jest
      .fn<(...args: (string | number)[]) => Promise<number>>()
      .mockResolvedValue(1);
    (service as unknown as { redis: { eval: typeof evalMock } }).redis = {
      eval: evalMock,
    };

    await expect(
      service.allow('User@Example.com', '203.0.113.10'),
    ).resolves.toBe(true);
    const args = evalMock.mock.calls[0]!;
    expect(args[1]).toBe(5);
    expect(args.slice(2, 7).join(':')).not.toContain('user@example.com');
    expect(args.slice(2, 7).join(':')).not.toContain('203.0.113.10');
    expect(args.slice(7)).toEqual([60000, 5, 10, 10, 80, 3600000, 86400000]);
  });
});
