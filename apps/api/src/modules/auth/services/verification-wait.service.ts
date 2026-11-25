import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { REALTIME_COMMAND_STORE } from '../../../infrastructure/realtime/realtime.tokens';
import type { RealtimeCommandStore } from '../../../infrastructure/realtime/realtime.types';

export const VERIFICATION_WAIT_TTL_SECONDS = 900;
const PURPOSE = 'EMAIL_VERIFICATION_WAIT';
export const VERIFICATION_CAPABILITY_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

export interface VerificationWatchGrant {
  capability: string;
  expiresAt: string;
}

export interface ResolvedVerificationCapability {
  userPublicId: string;
  expiresAt: Date;
}

/**
 * Short-lived capability that lets a not-yet-verified browser wait for
 * verification without a session. Only the SHA-256 digest is stored.
 */
@Injectable()
export class VerificationWaitService {
  private readonly logger = new Logger(VerificationWaitService.name);

  constructor(
    @Inject(REALTIME_COMMAND_STORE)
    private readonly store: RealtimeCommandStore,
    private readonly config: ConfigService,
  ) {}

  private keyOf(capability: string): string {
    return this.store.keyFor(
      'verification-wait',
      createHash('sha256').update(capability).digest('hex'),
    );
  }

  /** Best-effort: returns undefined when realtime is off or the store fails. */
  async issue(
    userPublicId: string,
  ): Promise<VerificationWatchGrant | undefined> {
    if (!(this.config.get<boolean>('realtime.enabled') ?? false))
      return undefined;
    try {
      const capability = randomBytes(32).toString('base64url');
      const expiresAt = new Date(
        Date.now() + VERIFICATION_WAIT_TTL_SECONDS * 1000,
      );
      await this.store.set(
        this.keyOf(capability),
        JSON.stringify({
          userPublicId,
          purpose: PURPOSE,
          expiresAt: expiresAt.toISOString(),
        }),
        VERIFICATION_WAIT_TTL_SECONDS,
      );
      return { capability, expiresAt: expiresAt.toISOString() };
    } catch (error) {
      this.logger.warn({
        event: 'verification_wait_issue_failed',
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return undefined;
    }
  }

  /** Throws when the store is unavailable; returns null for unknown/expired. */
  async resolve(
    capability: string,
  ): Promise<ResolvedVerificationCapability | null> {
    if (!VERIFICATION_CAPABILITY_PATTERN.test(capability)) return null;
    const raw = await this.store.get(this.keyOf(capability));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        userPublicId?: unknown;
        purpose?: unknown;
        expiresAt?: unknown;
      };
      if (
        parsed.purpose !== PURPOSE ||
        typeof parsed.userPublicId !== 'string' ||
        typeof parsed.expiresAt !== 'string'
      )
        return null;
      const expiresAt = new Date(parsed.expiresAt);
      if (!(expiresAt.getTime() > Date.now())) return null;
      return { userPublicId: parsed.userPublicId, expiresAt };
    } catch {
      return null;
    }
  }
}
