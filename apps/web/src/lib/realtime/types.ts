import type {
  RealtimeClientFrame,
  RealtimeResource,
  RealtimeServerFrame,
  RealtimeTopic,
} from '@hiresense/types';

export type { RealtimeClientFrame, RealtimeResource, RealtimeServerFrame, RealtimeTopic };

export type RealtimeStatus = 'idle' | 'connecting' | 'ready' | 'degraded' | 'disabled';

export type RealtimeInvalidationMode = 'active-run' | 'collection' | 'on-change';

export interface RealtimeInvalidationOptions {
  /** REST resource identity. Refcounted: one scheduler per key. */
  key: string;
  topics: RealtimeTopic[];
  resources: RealtimeResource[];
  /** Only events whose entityId equals this (or carry none) trigger a refresh. */
  entityId?: string;
  /** REST snapshot reload. Never assigns state from a WebSocket payload. */
  refresh: (signal: AbortSignal) => Promise<void>;
  mode: RealtimeInvalidationMode;
  /** True while data is pending/processing; drives the shorter active-run safety timers. */
  active?: boolean | (() => boolean);
}

export type RealtimeSubscription = (() => void) & {
  /** Re-evaluate scheduling when activity flips. */
  setActive(active: boolean): void;
  /** Request a coalesced snapshot refresh. */
  refreshNow(): void;
};

export interface ClientTransportHandlers {
  onOpen(): void;
  /** Parsed JSON message; validation is the caller's job. */
  onMessage(data: unknown): void;
  onClose(info: { code: number; reason: string }): void;
}

export interface ClientTransport {
  connect(handlers: ClientTransportHandlers): void;
  send(frame: RealtimeClientFrame): boolean;
  close(code?: number, reason?: string): void;
}
