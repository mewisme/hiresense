import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RealtimeValkeyClient } from './realtime-valkey.client';
import type {
  RealtimeBus,
  RealtimeBusMessage,
  RealtimeBusStatus,
} from './realtime.types';

@Injectable()
export class ValkeyRealtimeBus implements RealtimeBus, OnModuleDestroy {
  private readonly logger = new Logger(ValkeyRealtimeBus.name);
  private subscriber?: Redis;
  private handlers = new Set<(m: RealtimeBusMessage) => void>();
  private listeners = new Set<(s: RealtimeBusStatus) => void>();
  private status: RealtimeBusStatus = 'down';

  constructor(private readonly valkey: RealtimeValkeyClient) {}

  private get channel(): string {
    return `${this.valkey.prefix}:realtime:v1`;
  }

  async publish(message: RealtimeBusMessage): Promise<void> {
    const client = this.valkey.getCommandClient();
    await this.valkey.ensureConnected(client);
    await client.publish(this.channel, JSON.stringify(message));
  }

  onStatus(listener: (status: RealtimeBusStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setStatus(next: RealtimeBusStatus) {
    if (this.status === next) return;
    this.status = next;
    this.logger.log({ event: 'realtime_bus_status', status: next });
    for (const listener of this.listeners) listener(next);
  }

  async subscribe(
    handler: (message: RealtimeBusMessage) => void,
  ): Promise<() => Promise<void>> {
    this.handlers.add(handler);
    if (!this.subscriber) this.startSubscriber();
    return async () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) await this.stopSubscriber();
    };
  }

  private startSubscriber() {
    const client = this.valkey.create();
    this.subscriber = client;
    client.on('error', () => undefined);
    client.on('ready', () => {
      client
        .subscribe(this.channel)
        .then(() => {
          if (this.subscriber === client) this.setStatus('ready');
        })
        .catch(() => this.setStatus('down'));
    });
    client.on('close', () => this.setStatus('down'));
    client.on('end', () => this.setStatus('down'));
    client.on('message', (_channel: string, raw: string) => {
      let message: RealtimeBusMessage;
      try {
        message = JSON.parse(raw) as RealtimeBusMessage;
      } catch {
        return;
      }
      for (const handler of this.handlers) {
        try {
          handler(message);
        } catch {
          // handler failures must not break other consumers
        }
      }
    });
    // Reconnect forever with bounded backoff; lazyConnect requires an explicit start.
    client.options.retryStrategy = (times: number) =>
      Math.min(times * 500, 5000);
    client.connect().catch(() => undefined);
  }

  private async stopSubscriber() {
    const client = this.subscriber;
    this.subscriber = undefined;
    this.setStatus('down');
    if (!client) return;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.handlers.clear();
    await this.stopSubscriber();
  }
}
