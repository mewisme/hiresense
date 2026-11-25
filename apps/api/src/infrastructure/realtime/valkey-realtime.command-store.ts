import { Injectable } from '@nestjs/common';
import { RealtimeValkeyClient } from './realtime-valkey.client';
import type { RealtimeCommandStore } from './realtime.types';

@Injectable()
export class ValkeyRealtimeCommandStore implements RealtimeCommandStore {
  constructor(private readonly valkey: RealtimeValkeyClient) {}

  keyFor(...parts: string[]): string {
    return [this.valkey.prefix, 'realtime', 'v1', ...parts].join(':');
  }

  private async client() {
    const client = this.valkey.getCommandClient();
    await this.valkey.ensureConnected(client);
    return client;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const client = await this.client();
    await client.set(key, value, 'EX', ttlSeconds);
  }

  async get(key: string): Promise<string | null> {
    const client = await this.client();
    return client.get(key);
  }

  async getdel(key: string): Promise<string | null> {
    const client = await this.client();
    return client.getdel(key);
  }
}
