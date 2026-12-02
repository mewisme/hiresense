import { describe, expect, it, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { EmailVerificationRateLimitService } from './email-verification-rate-limit.service';

function configService(environment = 'production') {
  const values: Record<string, unknown> = {
    'app.isLocal': environment !== 'production',
    'queue.host': '127.0.0.1',
    'queue.port': 6379,
    'queue.database': 0,
    'queue.prefix': 'hiresense-test',
    'rateLimit.emailVerification.cooldownMs': 300000,
    'rateLimit.emailVerification.emailHourlyLimit': 2,
    'rateLimit.emailVerification.emailDailyLimit': 3,
    'rateLimit.emailVerification.ipHourlyLimit': 5,
    'rateLimit.emailVerification.globalDailyLimit': 50,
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
    expect(args.slice(7)).toEqual([300000, 2, 3, 5, 50, 3600000, 86400000]);
  });

  it('keeps password-reset budgets apart from verification but shares the global cap', async () => {
    const service = new EmailVerificationRateLimitService(configService());
    const evalMock = jest
      .fn<(...args: (string | number)[]) => Promise<number>>()
      .mockResolvedValue(1);
    (service as unknown as { redis: { eval: typeof evalMock } }).redis = {
      eval: evalMock,
    };

    await service.allow('a@example.com', '203.0.113.10');
    await service.allow('a@example.com', '203.0.113.10', 'password-reset');
    const verification = evalMock.mock.calls[0]!.slice(2, 7) as string[];
    const reset = evalMock.mock.calls[1]!.slice(2, 7) as string[];
    expect(reset.slice(0, 4).join()).toContain('password-reset');
    expect(verification.slice(0, 4).join()).not.toContain('password-reset');
    expect(reset[4]).toBe(verification[4]);
    for (let i = 0; i < 4; i++) expect(reset[i]).not.toBe(verification[i]);
  });

  it('does not rate limit outside production', async () => {
    const service = new EmailVerificationRateLimitService(
      configService('development'),
    );
    await expect(
      service.allow('User@Example.com', '203.0.113.10'),
    ).resolves.toBe(true);
    expect((service as unknown as { redis: unknown }).redis).toBeNull();
  });
});
