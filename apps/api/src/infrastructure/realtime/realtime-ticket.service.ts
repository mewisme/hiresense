import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { REALTIME_COMMAND_STORE } from './realtime.tokens';
import type { RealtimeCommandStore } from './realtime.types';

export const REALTIME_TICKET_TTL_SECONDS = 30;

export type RealtimeTicketPayload =
  | {
      kind: 'user';
      userPublicId: string;
      sessionPublicId: string;
      validUntil: string;
      origin: string;
    }
  | {
      kind: 'verification';
      userPublicId: string;
      validUntil: string;
      origin: string;
    };

@Injectable()
export class RealtimeTicketService {
  constructor(
    @Inject(REALTIME_COMMAND_STORE)
    private readonly store: RealtimeCommandStore,
  ) {}

  private keyOf(ticket: string): string {
    return this.store.keyFor(
      'ticket',
      createHash('sha256').update(ticket).digest('hex'),
    );
  }

  async issue(
    payload: RealtimeTicketPayload,
  ): Promise<{ ticket: string; expiresAt: string }> {
    const ticket = randomBytes(32).toString('base64url');
    await this.store.set(
      this.keyOf(ticket),
      JSON.stringify(payload),
      REALTIME_TICKET_TTL_SECONDS,
    );
    return {
      ticket,
      expiresAt: new Date(
        Date.now() + REALTIME_TICKET_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /** One-use: atomically consumed. Null when unknown/used/expired/origin mismatch. */
  async consume(
    ticket: string,
    origin: string,
  ): Promise<RealtimeTicketPayload | null> {
    const raw = await this.store.getdel(this.keyOf(ticket));
    if (!raw) return null;
    try {
      const payload = JSON.parse(raw) as RealtimeTicketPayload;
      if (payload.origin !== origin) return null;
      if (!(new Date(payload.validUntil).getTime() > Date.now())) return null;
      if (payload.kind !== 'user' && payload.kind !== 'verification')
        return null;
      return payload;
    } catch {
      return null;
    }
  }
}
