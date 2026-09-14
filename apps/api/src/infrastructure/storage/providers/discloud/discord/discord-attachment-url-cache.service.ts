import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const FALLBACK_TTL_MS = 5 * 60 * 1000;
const EXPIRY_SAFETY_MS = 30_000;

export function discordAttachmentUrlCacheTtlMs(
  url: string,
  now = Date.now(),
): number {
  try {
    const expires = new URL(url).searchParams.get('ex');
    if (!expires) return FALLBACK_TTL_MS;
    const expiresAt = Number.parseInt(expires, 16) * 1000;
    if (!Number.isFinite(expiresAt)) return FALLBACK_TTL_MS;
    return Math.max(0, expiresAt - now - EXPIRY_SAFETY_MS);
  } catch {
    return FALLBACK_TTL_MS;
  }
}

@Injectable()
export class DiscordAttachmentUrlCacheService implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(config: ConfigService) {
    this.redis = new Redis({
      host: config.getOrThrow<string>('queue.host'),
      port: config.getOrThrow<number>('queue.port'),
      username: config.get<string>('queue.username'),
      password: config.get<string>('queue.password'),
      db: config.getOrThrow<number>('queue.database'),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    this.prefix = `${config.getOrThrow<string>('queue.prefix')}:storage:discord-attachment-url`;
  }

  async get(messageId: string, attachmentId: string): Promise<string | null> {
    try {
      return await this.redis.get(this.key(messageId, attachmentId));
    } catch {
      return null;
    }
  }

  async set(
    messageId: string,
    attachmentId: string,
    url: string,
  ): Promise<void> {
    const ttlMs = discordAttachmentUrlCacheTtlMs(url);
    if (ttlMs <= 0) return;
    try {
      await this.redis.set(this.key(messageId, attachmentId), url, 'PX', ttlMs);
    } catch {
      // Cache is optional. Discord remains source of truth.
    }
  }

  async delete(messageId: string, attachmentId: string): Promise<void> {
    try {
      await this.redis.del(this.key(messageId, attachmentId));
    } catch {
      // Cache is optional. Discord remains source of truth.
    }
  }

  async onModuleDestroy() {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  private key(messageId: string, attachmentId: string) {
    return `${this.prefix}:${messageId}:${attachmentId}`;
  }
}
