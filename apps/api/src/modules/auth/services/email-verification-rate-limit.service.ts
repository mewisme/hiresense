import { createHash } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createRedisConnectionOptions } from '../../../infrastructure/queue/queue.connection';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CHECK_AND_INCREMENT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[2]) then return 0 end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[3]) then return 0 end
if tonumber(redis.call('GET', KEYS[4]) or '0') >= tonumber(ARGV[4]) then return 0 end
if tonumber(redis.call('GET', KEYS[5]) or '0') >= tonumber(ARGV[5]) then return 0 end
redis.call('SET', KEYS[1], '1', 'PX', ARGV[1])
local emailHour = redis.call('INCR', KEYS[2])
if emailHour == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[6]) end
local emailDay = redis.call('INCR', KEYS[3])
if emailDay == 1 then redis.call('PEXPIRE', KEYS[3], ARGV[7]) end
local ipHour = redis.call('INCR', KEYS[4])
if ipHour == 1 then redis.call('PEXPIRE', KEYS[4], ARGV[6]) end
local globalDay = redis.call('INCR', KEYS[5])
if globalDay == 1 then redis.call('PEXPIRE', KEYS[5], ARGV[7]) end
return 1
`;

export type EmailLimitPurpose = 'email-verification' | 'password-reset';

@Injectable()
export class EmailVerificationRateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger(EmailVerificationRateLimitService.name);
  private readonly redis: Redis | null;
  private readonly enabled: boolean;
  private readonly basePrefix: string;
  private readonly cooldownMs: number;
  private readonly emailHourlyLimit: number;
  private readonly emailDailyLimit: number;
  private readonly ipHourlyLimit: number;
  private readonly globalDailyLimit: number;

  constructor(config: ConfigService) {
    this.enabled = !config.getOrThrow<boolean>('app.isLocal');
    this.redis = this.enabled
      ? new Redis({
          ...createRedisConnectionOptions(config),
          lazyConnect: true,
          maxRetriesPerRequest: 1,
        })
      : null;
    this.basePrefix = `${config.getOrThrow<string>('queue.prefix')}:auth`;
    this.cooldownMs = config.getOrThrow<number>(
      'rateLimit.emailVerification.cooldownMs',
    );
    this.emailHourlyLimit = config.getOrThrow<number>(
      'rateLimit.emailVerification.emailHourlyLimit',
    );
    this.emailDailyLimit = config.getOrThrow<number>(
      'rateLimit.emailVerification.emailDailyLimit',
    );
    this.ipHourlyLimit = config.getOrThrow<number>(
      'rateLimit.emailVerification.ipHourlyLimit',
    );
    this.globalDailyLimit = config.getOrThrow<number>(
      'rateLimit.emailVerification.globalDailyLimit',
    );
  }

  /**
   * Consumes one delivery from the budgets of `purpose`. The per-email and
   * per-IP budgets are separate for each purpose; the global daily cap is
   * shared so the provider quota holds. Nothing is consumed on refusal.
   */
  async allow(
    email: string,
    ipAddress?: string,
    purpose: EmailLimitPurpose = 'email-verification',
  ): Promise<boolean> {
    if (!this.enabled || !this.redis) return true;
    const prefix = `${this.basePrefix}:${purpose}`;
    const emailKey = this.hash(email.trim().toLowerCase());
    const ipKey = this.hash(ipAddress?.trim() || 'unknown');
    try {
      const result = await this.redis.eval(
        CHECK_AND_INCREMENT,
        5,
        `${prefix}:cooldown:${emailKey}`,
        `${prefix}:email-hour:${emailKey}`,
        `${prefix}:email-day:${emailKey}`,
        `${prefix}:ip-hour:${ipKey}`,
        `${this.basePrefix}:email-verification:global-day`,
        this.cooldownMs,
        this.emailHourlyLimit,
        this.emailDailyLimit,
        this.ipHourlyLimit,
        this.globalDailyLimit,
        HOUR_MS,
        DAY_MS,
      );
      return Number(result) === 1;
    } catch {
      this.logger.warn(
        'Email rate limiter unavailable; email delivery blocked',
      );
      return false;
    }
  }

  async onModuleDestroy() {
    if (!this.redis) return;
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  private hash(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }
}
