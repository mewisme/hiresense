import { describe, expect, it } from '@jest/globals';
import {
  parseValkeyUrl,
  queueConfig,
  resolveQueueConfig,
} from './queue.config';

describe('queue config', () => {
  describe('parseValkeyUrl', () => {
    it('parses standard redis:// connection string', () => {
      const parsed = parseValkeyUrl('redis://127.0.0.1:6379');
      expect(parsed).toEqual({
        host: '127.0.0.1',
        port: 6379,
        username: undefined,
        password: undefined,
        database: undefined,
        tls: false,
      });
    });

    it('parses credentials and database index from redis:// URL', () => {
      const parsed = parseValkeyUrl(
        'redis://user_name:my%40secret@cluster.redis:6381/3',
      );
      expect(parsed).toEqual({
        host: 'cluster.redis',
        port: 6381,
        username: 'user_name',
        password: 'my@secret',
        database: 3,
        tls: false,
      });
    });

    it('parses valkey:// scheme correctly', () => {
      const parsed = parseValkeyUrl(
        'valkey://default:secret@valkey-cache.internal:6379/1',
      );
      expect(parsed).toEqual({
        host: 'valkey-cache.internal',
        port: 6379,
        username: 'default',
        password: 'secret',
        database: 1,
        tls: false,
      });
    });

    it('detects TLS from rediss:// and valkeys:// protocols', () => {
      const rediss = parseValkeyUrl('rediss://cache.upstash.io:6380/0');
      expect(rediss.tls).toBe(true);
      expect(rediss.port).toBe(6380);
      const valkeys = parseValkeyUrl('valkeys://cache.internal/2');
      expect(valkeys.tls).toBe(true);
      expect(valkeys.port).toBeUndefined();
      expect(valkeys.database).toBe(2);

      const resolvedValkeys = resolveQueueConfig({
        BACKEND_VALKEY_URL: 'valkeys://cache.internal/2',
      });
      expect(resolvedValkeys.port).toBe(6380);
    });
    it('detects TLS from tls=true query parameter', () => {
      const parsed = parseValkeyUrl('redis://redis.domain.com:6379/0?tls=true');
      expect(parsed.tls).toBe(true);
    });
  });

  describe('resolveQueueConfig', () => {
    it('resolves config from BACKEND_VALKEY_URL', () => {
      const env = {
        BACKEND_VALKEY_URL: 'redis://default:mypassword@valkey.remote:6385/2',
      };
      const resolved = resolveQueueConfig(env);
      expect(resolved.url).toBe(env.BACKEND_VALKEY_URL);
      expect(resolved.host).toBe('valkey.remote');
      expect(resolved.port).toBe(6385);
      expect(resolved.username).toBe('default');
      expect(resolved.password).toBe('mypassword');
      expect(resolved.database).toBe(2);
      expect(resolved.tls).toBe(false);
    });

    it('resolves TLS credentials from BACKEND_VALKEY_URL', () => {
      const env = {
        BACKEND_VALKEY_URL: 'rediss://:secret@redis.remote:6380/1',
      };
      const resolved = resolveQueueConfig(env);
      expect(resolved.host).toBe('redis.remote');
      expect(resolved.port).toBe(6380);
      expect(resolved.password).toBe('secret');
      expect(resolved.database).toBe(1);
      expect(resolved.tls).toBe(true);
    });

    it('resolves config from individual BACKEND_VALKEY_* variables', () => {
      const env = {
        BACKEND_VALKEY_HOST: 'valkey-host',
        BACKEND_VALKEY_PORT: '6382',
        BACKEND_VALKEY_USERNAME: 'valkey_user',
        BACKEND_VALKEY_PASSWORD: 'valkey_pass',
        BACKEND_VALKEY_DATABASE: '4',
        BACKEND_VALKEY_TLS: 'true',
        BACKEND_QUEUE_PREFIX: 'test_prefix',
      };
      const resolved = resolveQueueConfig(env);
      expect(resolved.url).toBeUndefined();
      expect(resolved.host).toBe('valkey-host');
      expect(resolved.port).toBe(6382);
      expect(resolved.username).toBe('valkey_user');
      expect(resolved.password).toBe('valkey_pass');
      expect(resolved.database).toBe(4);
      expect(resolved.tls).toBe(true);
      expect(resolved.prefix).toBe('test_prefix');
    });

    it('falls back to local defaults when no env variables are set', () => {
      const resolved = resolveQueueConfig({});
      expect(resolved.host).toBe('127.0.0.1');
      expect(resolved.port).toBe(6379);
      expect(resolved.username).toBeUndefined();
      expect(resolved.password).toBeUndefined();
      expect(resolved.database).toBe(0);
      expect(resolved.tls).toBe(false);
      expect(resolved.prefix).toBe('hiresense');
    });

    it('throws when BACKEND_VALKEY_TLS is not a valid boolean string', () => {
      expect(() =>
        resolveQueueConfig({
          BACKEND_VALKEY_TLS: 'maybe',
        }),
      ).toThrow('Invalid boolean for BACKEND_VALKEY_TLS');
    });

    it('rejects rediss:// with an explicit BACKEND_VALKEY_TLS=false', () => {
      expect(() =>
        resolveQueueConfig({
          BACKEND_VALKEY_URL: 'rediss://:secret@redis.remote:6380/0',
          BACKEND_VALKEY_TLS: 'false',
        }),
      ).toThrow('contradicts the TLS scheme');
    });

    it.each([undefined, ''])(
      'uses the rediss:// scheme for TLS when BACKEND_VALKEY_TLS is %p (template/overlay default)',
      (tlsValue) => {
        const resolved = resolveQueueConfig({
          BACKEND_VALKEY_URL: 'rediss://:secret@redis.remote/0',
          BACKEND_VALKEY_HOST: '',
          BACKEND_VALKEY_PORT: '',
          ...(tlsValue === undefined ? {} : { BACKEND_VALKEY_TLS: tlsValue }),
        });
        expect(resolved.tls).toBe(true);
        expect(resolved.host).toBe('redis.remote');
        expect(resolved.port).toBe(6380);
      },
    );

    it('keeps redis:// with an explicit BACKEND_VALKEY_TLS=true as a TLS upgrade', () => {
      const resolved = resolveQueueConfig({
        BACKEND_VALKEY_URL: 'redis://:secret@redis.remote/0',
        BACKEND_VALKEY_TLS: 'true',
      });
      expect(resolved.tls).toBe(true);
      expect(resolved.port).toBe(6380);
    });

    it('throws when BACKEND_VALKEY_URL is completely invalid', () => {
      expect(() =>
        resolveQueueConfig({
          BACKEND_VALKEY_URL: 'not a url',
        }),
      ).toThrow('Invalid BACKEND_VALKEY_URL');
    });
  });

  describe('worker lock config', () => {
    it('defaults to BullMQ 30s lock and stalled interval', () => {
      const resolved = resolveQueueConfig({});
      expect(resolved.lockDurationMs).toBe(30_000);
      expect(resolved.stalledIntervalMs).toBe(30_000);
    });

    it('accepts overrides and rejects out-of-range values', () => {
      const resolved = resolveQueueConfig({
        BACKEND_QUEUE_LOCK_DURATION_MS: '120000',
        BACKEND_QUEUE_STALLED_INTERVAL_MS: '60000',
      });
      expect(resolved.lockDurationMs).toBe(120_000);
      expect(resolved.stalledIntervalMs).toBe(60_000);
      expect(() =>
        resolveQueueConfig({ BACKEND_QUEUE_LOCK_DURATION_MS: '100' }),
      ).toThrow('BACKEND_QUEUE_LOCK_DURATION_MS');
      expect(() =>
        resolveQueueConfig({ BACKEND_QUEUE_STALLED_INTERVAL_MS: 'abc' }),
      ).toThrow('BACKEND_QUEUE_STALLED_INTERVAL_MS');
    });
  });

  describe('recovery config', () => {
    it('defaults to enabled with bounded backoff', () => {
      expect(resolveQueueConfig({}).recovery).toEqual({
        enabled: true,
        maxAttempts: 5,
        baseDelayMs: 60_000,
        maxDelayMs: 7_200_000,
        batchSize: 50,
        failedWindowHours: 24,
        missingWindowHours: 72,
      });
    });

    it('can be disabled and overridden', () => {
      const recovery = resolveQueueConfig({
        WORKER_RECOVERY_ENABLED: 'false',
        WORKER_RECOVERY_MAX_ATTEMPTS: '3',
      }).recovery;
      expect(recovery.enabled).toBe(false);
      expect(recovery.maxAttempts).toBe(3);
    });

    it('rejects invalid integers and max delay below base delay', () => {
      expect(() =>
        resolveQueueConfig({ WORKER_RECOVERY_MAX_ATTEMPTS: '0' }),
      ).toThrow(
        'WORKER_RECOVERY_MAX_ATTEMPTS must be an integer between 1 and 20',
      );
      expect(() =>
        resolveQueueConfig({ WORKER_RECOVERY_BATCH_SIZE: 'abc' }),
      ).toThrow('WORKER_RECOVERY_BATCH_SIZE');
      expect(() =>
        resolveQueueConfig({
          WORKER_RECOVERY_BASE_DELAY_MS: '120000',
          WORKER_RECOVERY_MAX_DELAY_MS: '60000',
        }),
      ).toThrow('WORKER_RECOVERY_MAX_DELAY_MS');
    });
  });

  describe('queueConfig', () => {
    it('returns queue property in format expected by Nest ConfigService', () => {
      const config = queueConfig();
      expect(config).toHaveProperty('queue');
      expect(typeof config.queue.host).toBe('string');
      expect(typeof config.queue.port).toBe('number');
      expect(typeof config.queue.database).toBe('number');
      expect(typeof config.queue.tls).toBe('boolean');
    });
  });
});
