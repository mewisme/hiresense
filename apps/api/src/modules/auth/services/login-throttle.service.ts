import { createHash } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { createRedisConnectionOptions } from '../../../infrastructure/queue/queue.connection';

/** 429 for a throttled credential check; carries the delay for Retry-After. */
export class LoginThrottledException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        message: 'Too many failed attempts. Try again later.',
        code: 'AUTH_LOGIN_THROTTLED',
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

// KEYS: failures, lock, level. ARGV: maxFailures, windowMs, baseLockMs,
// maxLockMs, levelTtlMs. The failure counter is kept after a lock so that the
// first wrong guess once it ends re-locks at the next, longer level.
const RECORD_FAILURE = `
local failures = redis.call('INCR', KEYS[1])
if failures == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
if failures < tonumber(ARGV[1]) then return 0 end
local level = redis.call('INCR', KEYS[3])
redis.call('PEXPIRE', KEYS[3], ARGV[5])
local lock = math.floor(math.min(tonumber(ARGV[3]) * (2 ^ (level - 1)), tonumber(ARGV[4])))
redis.call('SET', KEYS[2], '1', 'PX', lock)
return lock
`;

/**
 * Per-account throttle for credential checks. The key is a hash of the
 * normalized identifier whether or not the account exists, so a refusal never
 * reveals account existence. A locked identifier is refused before any
 * password is verified, so the correct password is not an oracle either.
 */
@Injectable()
export class LoginThrottleService implements OnModuleDestroy {
  private readonly logger = new Logger(LoginThrottleService.name);
  private readonly redis: Redis;
  private readonly prefix: string;
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly baseLockMs: number;
  private readonly maxLockMs: number;
  private readonly levelTtlMs: number;

  constructor(config: ConfigService) {
    this.redis = new Redis({
      ...createRedisConnectionOptions(config),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    this.prefix = `${config.getOrThrow<string>('queue.prefix')}:auth:login-failure`;
    const read = (key: string) =>
      config.getOrThrow<number>(`rateLimit.loginFailure.${key}`);
    this.maxFailures = read('maxFailures');
    this.windowMs = read('windowMs');
    this.baseLockMs = read('baseLockMs');
    this.maxLockMs = read('maxLockMs');
    this.levelTtlMs = read('levelTtlMs');
  }

  /** Throws LoginThrottledException while the identifier is locked. */
  async assertNotLocked(identifier: string): Promise<void> {
    const keys = this.keys(identifier);
    try {
      const remainingMs = await this.redis.pttl(keys.lock);
      if (remainingMs > 0)
        throw new LoginThrottledException(Math.ceil(remainingMs / 1000));
    } catch (error) {
      if (error instanceof LoginThrottledException) throw error;
      this.logger.warn('Login throttle unavailable; check skipped');
    }
  }

  async recordFailure(identifier: string): Promise<void> {
    const keys = this.keys(identifier);
    try {
      await this.redis.eval(
        RECORD_FAILURE,
        3,
        keys.failures,
        keys.lock,
        keys.level,
        this.maxFailures,
        this.windowMs,
        this.baseLockMs,
        this.maxLockMs,
        this.levelTtlMs,
      );
    } catch {
      this.logger.warn('Login throttle unavailable; failure not recorded');
    }
  }

  async reset(identifier: string): Promise<void> {
    const keys = this.keys(identifier);
    try {
      await this.redis.del(keys.failures, keys.lock, keys.level);
    } catch {
      this.logger.warn('Login throttle unavailable; counters not reset');
    }
  }

  async onModuleDestroy() {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  private keys(identifier: string) {
    const id = createHash('sha256')
      .update(identifier.trim().toLowerCase())
      .digest('hex');
    return {
      failures: `${this.prefix}:failures:${id}`,
      lock: `${this.prefix}:lock:${id}`,
      level: `${this.prefix}:level:${id}`,
    };
  }
}
