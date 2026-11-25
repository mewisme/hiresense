import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { createRedisConnectionOptions } from '../queue/queue.connection';

export const REALTIME_OPERATION_TIMEOUT_MS = 1000;

/** Lazily created realtime-only Valkey clients (never shared with BullMQ/throttler). */
@Injectable()
export class RealtimeValkeyClient implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeValkeyClient.name);
  private command?: Redis;

  constructor(private readonly config: ConfigService) {}

  get prefix(): string {
    return this.config.getOrThrow<string>('queue.prefix');
  }

  get enabled(): boolean {
    return this.config.get<boolean>('realtime.enabled') ?? false;
  }

  getCommandClient(): Redis {
    if (!this.command) {
      this.command = this.create();
      this.command.on('error', () => undefined);
    }
    return this.command;
  }

  create(): Redis {
    return new Redis({
      ...createRedisConnectionOptions(this.config),
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: REALTIME_OPERATION_TIMEOUT_MS,
      connectTimeout: REALTIME_OPERATION_TIMEOUT_MS,
    });
  }

  async ensureConnected(client: Redis): Promise<void> {
    if (client.status === 'ready') return;
    if (client.status === 'wait' || client.status === 'end')
      await client.connect();
    else if (client.status !== 'connecting' && client.status !== 'connect')
      return;
    else
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('realtime valkey connect timeout')),
          REALTIME_OPERATION_TIMEOUT_MS,
        );
        client.once('ready', () => {
          clearTimeout(timer);
          resolve();
        });
      });
  }

  async onModuleDestroy(): Promise<void> {
    const client = this.command;
    this.command = undefined;
    if (!client) return;
    try {
      await client.quit();
    } catch (error) {
      this.logger.warn({
        event: 'realtime_valkey_quit_failed',
        message: error instanceof Error ? error.name : 'unknown',
      });
      client.disconnect();
    }
  }
}
