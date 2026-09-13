import type { ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';

export function createQueueConnection(
  config: ConfigService,
): ConnectionOptions {
  return {
    host: config.getOrThrow<string>('queue.host'),
    port: config.getOrThrow<number>('queue.port'),
    username: config.get<string>('queue.username'),
    password: config.get<string>('queue.password'),
    db: config.getOrThrow<number>('queue.database'),
    maxRetriesPerRequest: null,
  };
}
