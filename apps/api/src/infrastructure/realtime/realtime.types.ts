import type { RealtimeResource, RealtimeServerFrame } from '@hiresense/types';

export type AdminRealtimeStream =
  'ai-runs' | 'notification-operations' | 'recruiter-requests';

/** Internal routing metadata. Never serialized to clients. All IDs are public IDs. */
export type RealtimeAudience =
  | { kind: 'user'; userId: string }
  | {
      kind: 'application';
      applicationId: string;
      companyId: string;
      candidateUserId: string;
    }
  | { kind: 'job'; jobId: string; companyId: string }
  | { kind: 'admin'; stream: AdminRealtimeStream }
  | { kind: 'verification'; userId: string }
  | { kind: 'session'; sessionId: string };

export interface RealtimePublication {
  resource: RealtimeResource;
  entityId?: string;
  audience: RealtimeAudience;
}

export interface RealtimeBusMessage extends RealtimePublication {
  id: string;
  occurredAt: string;
}

export type RealtimeBusStatus = 'ready' | 'down';

export interface RealtimePublisher {
  publish(input: RealtimePublication): Promise<void>;
}

export interface RealtimeBus {
  publish(message: RealtimeBusMessage): Promise<void>;
  subscribe(
    handler: (message: RealtimeBusMessage) => void,
  ): Promise<() => Promise<void>>;
  /** Fires when the subscriber becomes (un)available. Returns an unlisten fn. */
  onStatus(listener: (status: RealtimeBusStatus) => void): () => void;
}

/** Short-lived key/value store for one-use tickets and capabilities. */
export interface RealtimeCommandStore {
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<string | null>;
  /** Atomic read-and-delete. */
  getdel(key: string): Promise<string | null>;
  keyFor(...parts: string[]): string;
}

export interface RealtimeConnection {
  id: string;
  send(frame: RealtimeServerFrame): boolean;
  close(code: number, reason: string): void;
}
