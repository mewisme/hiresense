import type { ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';
import type { RedisOptions } from 'ioredis';

export function createRedisConnectionOptions(
  config: ConfigService,
): RedisOptions {
  const host = config.getOrThrow<string>('queue.host');
  const port = config.getOrThrow<number>('queue.port');
  const username = config.get<string>('queue.username');
  const password = config.get<string>('queue.password');
  const db = config.getOrThrow<number>('queue.database');
  const useTls = config.get<boolean>('queue.tls') ?? false;

  const options: RedisOptions = {
    host,
    port,
    username,
    password,
    db,
  };

  if (useTls) {
    options.tls = {
      servername: host,
    };
  }

  return options;
}

export function createQueueConnection(
  config: ConfigService,
): ConnectionOptions {
  const base = createRedisConnectionOptions(config);
  return {
    ...base,
    maxRetriesPerRequest: null,
  };
}
