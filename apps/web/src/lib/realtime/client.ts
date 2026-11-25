import type { RealtimeConfigResponse } from '@hiresense/types';
import { apiRequest, ApiError } from '@/lib/api-client';
import type {
  ClientTransport,
  RealtimeResource,
  RealtimeServerFrame,
  RealtimeStatus,
  RealtimeTopic,
} from './types';
import { createWebSocketTransport } from './ws-transport';

// Compile-time exhaustive: adding a resource to @hiresense/types forces an update here.
const RESOURCE_SET: Record<RealtimeResource, true> = {
  notifications: true,
  'resume-analysis': true,
  matching: true,
  recommendations: true,
  'job-intelligence': true,
  applications: true,
  interviews: true,
  activity: true,
  account: true,
  access: true,
  'ai-runs': true,
  'notification-operations': true,
  'recruiter-requests': true,
};

const STATIC_TOPICS = new Set<string>([
  'me',
  'recruiter:applications',
  'admin:ai-runs',
  'admin:notification-operations',
  'admin:recruiter-requests',
]);

const MAX_TOPIC_SUFFIX = 128;
const SUBSCRIBE_BATCH = 32;
const CONNECT_TIMEOUT_MS = 10_000;
const PING_INTERVAL_MS = 25_000;
const SILENCE_LIMIT_MS = 60_000;
const WATCHDOG_TICK_MS = 5_000;
const CONFIG_RETRY_MS = 30_000;
const RECHECK_MIN_GAP_MS = 5_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

let cachedUrl: string | null | undefined;

/** Browser-visible WebSocket URL, read once. null => realtime disabled (REST polling only). */
export function readRealtimeUrl(): string | null {
  if (cachedUrl !== undefined) return cachedUrl;
  cachedUrl = resolveRealtimeUrl();
  return cachedUrl;
}

function resolveRealtimeUrl(): string | null {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return null;
  const raw = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function isTopic(value: unknown): value is RealtimeTopic {
  if (typeof value !== 'string') return false;
  if (STATIC_TOPICS.has(value)) return true;
  for (const prefix of ['application:', 'job:']) {
    if (value.startsWith(prefix)) {
      const suffix = value.length - prefix.length;
      return suffix > 0 && suffix <= MAX_TOPIC_SUFFIX;
    }
  }
  return false;
}

function topicList(value: unknown): RealtimeTopic[] | null {
  if (!Array.isArray(value) || value.length > 256) return null;
  return value.every(isTopic) ? (value as RealtimeTopic[]) : null;
}

export type DecodedFrame =
  { kind: 'frame'; frame: RealtimeServerFrame } | { kind: 'ignore' } | { kind: 'incompatible' };

const IGNORE: DecodedFrame = { kind: 'ignore' };

/** Runtime validation of a server frame. Unknown/malformed frames are dropped. */
export function decodeServerFrame(data: unknown): DecodedFrame {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return IGNORE;
  const raw = data as Record<string, unknown>;
  if (raw.v === undefined) return IGNORE;
  if (raw.v !== 1) return { kind: 'incompatible' };
  const type = raw.type;
  if (typeof type !== 'string') return IGNORE;
  const ok = (frame: RealtimeServerFrame): DecodedFrame => ({ kind: 'frame', frame });

  switch (type) {
    case 'ready': {
      const { connectionId, heartbeatMs } = raw;
      if (typeof connectionId !== 'string' || typeof heartbeatMs !== 'number') return IGNORE;
      return ok({ v: 1, type, connectionId, heartbeatMs: 25000 });
    }
    case 'subscribed': {
      const topics = topicList(raw.topics);
      const { requestId } = raw;
      if (typeof requestId !== 'string' || !topics) return IGNORE;
      return ok({ v: 1, type, requestId, topics });
    }
    case 'denied': {
      const topics = topicList(raw.topics);
      const { code, requestId } = raw;
      if (!topics) return IGNORE;
      if (code !== 'FORBIDDEN' && code !== 'LIMIT_EXCEEDED') return IGNORE;
      if (requestId === undefined) return ok({ v: 1, type, topics, code });
      if (typeof requestId !== 'string') return IGNORE;
      return ok({ v: 1, type, requestId, topics, code });
    }
    case 'invalidate': {
      const { id, topic, resource, occurredAt, entityId } = raw;
      if (typeof id !== 'string' || !isTopic(topic)) return IGNORE;
      if (typeof resource !== 'string' || !isResource(resource)) return IGNORE;
      if (typeof occurredAt !== 'string') return IGNORE;
      if (entityId === undefined) return ok({ v: 1, type, id, topic, resource, occurredAt });
      if (typeof entityId !== 'string') return IGNORE;
      return ok({ v: 1, type, id, topic, resource, entityId, occurredAt });
    }
    case 'pong': {
      const { id } = raw;
      return typeof id === 'string' ? ok({ v: 1, type, id }) : IGNORE;
    }
    case 'reauthenticate':
    case 'session-invalidated':
    case 'email-verified':
    case 'unavailable':
      return ok({ v: 1, type });
    default:
      return IGNORE;
  }
}

function isResource(value: string): value is RealtimeResource {
  return Object.hasOwn(RESOURCE_SET, value);
}

type ConfigOutcome = 'enabled' | 'disabled' | 'incompatible';

async function discover(signal: AbortSignal): Promise<ConfigOutcome> {
  let config: unknown;
  try {
    config = await apiRequest<RealtimeConfigResponse>('/api/realtime/config', { signal });
  } catch (error) {
    // 5xx/network are transient; any other client error means the server has no realtime.
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) return 'disabled';
    throw error;
  }
  if (config === null || typeof config !== 'object') return 'disabled';
  const body = config as Partial<RealtimeConfigResponse>;
  if (body.enabled !== true) return 'disabled';
  if (body.protocolVersion !== 1) return 'incompatible';
  if (!Array.isArray(body.transports) || !body.transports.includes('websocket')) return 'disabled';
  return 'enabled';
}

export type TicketResult = { kind: 'ticket'; ticket: string } | { kind: 'stop' };

export type TopicState = 'pending' | 'subscribed' | 'denied';

type InvalidateFrame = Extract<RealtimeServerFrame, { type: 'invalidate' }>;

export interface RealtimeSessionEvents {
  onStatus?(status: RealtimeStatus): void;
  onReady?(): void;
  onTopicStateChange?(): void;
  onSubscribed?(topics: RealtimeTopic[]): void;
  onDenied?(topics: RealtimeTopic[]): void;
  onInvalidate?(frame: InvalidateFrame): void;
  onSessionInvalidated?(): void;
  onEmailVerified?(): void;
}

export interface RealtimeSessionOptions {
  url: string;
  /** Must return a fresh one-use ticket per call. Throw for retryable failures. */
  acquireTicket(signal: AbortSignal): Promise<TicketResult>;
  events: RealtimeSessionEvents;
  createTransport?: (url: string) => ClientTransport;
}

type Outcome =
  | { type: 'stop' }
  | { type: 'disabled' }
  | { type: 'incompatible' }
  | { type: 'config-error' }
  | { type: 'closed'; wasReady: boolean; immediate: boolean };

function backoffDelay(failures: number): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(base * (0.5 + Math.random() * 0.5));
}

/**
 * One WebSocket lifecycle: discovery -> ticket -> authenticate -> ready -> (subscribe) with
 * reconnect/backoff. Transport readiness is separate from per-topic subscription readiness.
 * Never throws to callers; failures degrade to REST polling driven by the invalidation store.
 */
export class RealtimeSession {
  private readonly life = new AbortController();
  private readonly createTransport: (url: string) => ClientTransport;
  private disposed = false;
  private started = false;
  private currentStatus: RealtimeStatus = 'idle';
  private wake: (() => void) | null = null;
  private lastRecheckAt = 0;
  private finishConnection: ((outcome: Outcome) => void) | null = null;

  private desired = new Set<RealtimeTopic>();
  private readonly states = new Map<RealtimeTopic, TopicState>();
  private readonly pending = new Map<string, RealtimeTopic[]>();
  private syncTimer: number | undefined;
  private sendFrame: ClientTransport['send'] | null = null;
  private requestSeq = 0;

  constructor(private readonly options: RealtimeSessionOptions) {
    this.createTransport = options.createTransport ?? createWebSocketTransport;
  }

  get status(): RealtimeStatus {
    return this.currentStatus;
  }

  topicState(topic: RealtimeTopic): TopicState | undefined {
    return this.states.get(topic);
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', this.onWake);
      document.addEventListener('visibilitychange', this.onWake);
    }
    void this.run();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', this.onWake);
      document.removeEventListener('visibilitychange', this.onWake);
    }
    clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
    this.life.abort();
    this.finishConnection?.({ type: 'stop' });
    this.wake?.();
    this.states.clear();
    this.pending.clear();
  }

  /** Replace the set of topics the connection should hold. Restricted sessions never call this. */
  setTopics(topics: ReadonlySet<RealtimeTopic>): void {
    this.desired = new Set(topics);
    this.scheduleSync();
  }

  /** Re-request topics previously denied (e.g. after an access change). */
  retryDenied(): void {
    let changed = false;
    for (const [topic, state] of this.states) {
      if (state === 'denied') {
        this.states.delete(topic);
        changed = true;
      }
    }
    if (changed) this.scheduleSync();
  }

  private readonly onWake = () => {
    if (!this.wake) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - this.lastRecheckAt < RECHECK_MIN_GAP_MS) return;
    this.lastRecheckAt = now;
    this.wake();
  };

  private setStatus(next: RealtimeStatus): void {
    if (this.disposed || this.currentStatus === next) return;
    this.currentStatus = next;
    this.options.events.onStatus?.(next);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.disposed) {
        resolve();
        return;
      }
      let timer: number | undefined;
      const done = () => {
        clearTimeout(timer);
        if (this.wake === done) this.wake = null;
        resolve();
      };
      if (Number.isFinite(ms)) timer = window.setTimeout(done, ms);
      this.wake = done;
    });
  }

  private async waitUntilVisible(): Promise<void> {
    while (
      !this.disposed &&
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible'
    ) {
      await this.sleep(Number.POSITIVE_INFINITY);
    }
  }

  private async run(): Promise<void> {
    let failures = 0;
    while (!this.disposed) {
      const outcome = await this.attempt();
      if (this.disposed) return;
      switch (outcome.type) {
        case 'stop':
          return;
        case 'disabled':
          this.setStatus('disabled');
          await this.sleep(Number.POSITIVE_INFINITY);
          failures = 0;
          break;
        case 'incompatible':
          this.setStatus('degraded');
          await this.sleep(Number.POSITIVE_INFINITY);
          failures = 0;
          break;
        case 'config-error':
          this.setStatus('degraded');
          await this.sleep(CONFIG_RETRY_MS);
          await this.waitUntilVisible();
          break;
        case 'closed':
          failures = outcome.wasReady ? 0 : failures + 1;
          this.setStatus('degraded');
          await this.sleep(outcome.immediate ? 0 : backoffDelay(failures));
          break;
      }
    }
  }

  private async attempt(): Promise<Outcome> {
    const signal = this.life.signal;
    if (this.currentStatus === 'idle' || this.currentStatus === 'disabled') {
      this.setStatus('connecting');
    }
    let config: ConfigOutcome;
    try {
      config = await discover(signal);
    } catch {
      return this.disposed ? { type: 'stop' } : { type: 'config-error' };
    }
    if (this.disposed) return { type: 'stop' };
    if (config === 'disabled') return { type: 'disabled' };
    if (config === 'incompatible') return { type: 'incompatible' };

    let ticket: TicketResult;
    try {
      ticket = await this.options.acquireTicket(signal);
    } catch {
      return this.disposed
        ? { type: 'stop' }
        : { type: 'closed', wasReady: false, immediate: false };
    }
    if (this.disposed || ticket.kind === 'stop') return { type: 'stop' };
    return this.connect(ticket.ticket);
  }

  private connect(ticket: string): Promise<Outcome> {
    return new Promise<Outcome>((resolve) => {
      const transport = this.createTransport(this.options.url);
      let ready = false;
      let settled = false;
      let heartbeat: number | undefined;
      let watchdog: number | undefined;
      let lastTraffic = Date.now();
      let lastTick = Date.now();
      let graceUntil = 0;
      let pingSeq = 0;

      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        clearInterval(heartbeat);
        clearInterval(watchdog);
        transport.close(outcome.type === 'closed' && outcome.wasReady ? 1000 : 4000);
        if (this.finishConnection === finish) this.finishConnection = null;
        if (this.sendFrame === send) this.sendFrame = null;
        clearTimeout(this.syncTimer);
        this.syncTimer = undefined;
        const hadStates = this.states.size > 0;
        this.states.clear();
        this.pending.clear();
        if (hadStates) this.options.events.onTopicStateChange?.();
        resolve(outcome);
      };
      const send: ClientTransport['send'] = (frame) => {
        if (settled) return false;
        const sent = transport.send(frame);
        if (!sent) finish({ type: 'closed', wasReady: ready, immediate: false });
        return sent;
      };
      const connectTimer = window.setTimeout(
        () => finish({ type: 'closed', wasReady: false, immediate: false }),
        CONNECT_TIMEOUT_MS,
      );
      this.finishConnection = finish;

      const onReady = (heartbeatMs: number) => {
        ready = true;
        clearTimeout(connectTimer);
        this.sendFrame = send;
        lastTraffic = Date.now();
        lastTick = lastTraffic;
        this.setStatus('ready');
        const interval = Math.min(Math.max(heartbeatMs, 5_000), PING_INTERVAL_MS);
        heartbeat = window.setInterval(() => {
          pingSeq += 1;
          send({ v: 1, type: 'ping', id: String(pingSeq) });
        }, interval);
        watchdog = window.setInterval(() => {
          const now = Date.now();
          // Throttled/suspended timers: grant a grace window instead of misreading silence.
          if (now - lastTick > 3 * WATCHDOG_TICK_MS) {
            graceUntil = now + 20_000;
            pingSeq += 1;
            send({ v: 1, type: 'ping', id: String(pingSeq) });
          }
          lastTick = now;
          if (now > graceUntil && now - lastTraffic > SILENCE_LIMIT_MS) {
            finish({ type: 'closed', wasReady: false, immediate: false });
          }
        }, WATCHDOG_TICK_MS);
        this.options.events.onReady?.();
        this.flushSync();
      };

      transport.connect({
        onOpen: () => {
          send({ v: 1, type: 'authenticate', ticket });
        },
        onMessage: (data) => {
          if (settled) return;
          const decoded = decodeServerFrame(data);
          if (decoded.kind === 'incompatible') {
            finish({ type: 'incompatible' });
            return;
          }
          if (decoded.kind === 'ignore') return;
          lastTraffic = Date.now();
          const frame = decoded.frame;
          if (!ready) {
            if (frame.type === 'ready') onReady(frame.heartbeatMs);
            else if (frame.type === 'unavailable') {
              finish({ type: 'closed', wasReady: false, immediate: false });
            }
            return;
          }
          this.handleFrame(frame, finish);
        },
        onClose: ({ code }) => {
          finish({ type: 'closed', wasReady: ready, immediate: ready && code === 4401 });
        },
      });
    });
  }

  private handleFrame(frame: RealtimeServerFrame, finish: (outcome: Outcome) => void): void {
    const events = this.options.events;
    switch (frame.type) {
      case 'subscribed': {
        const requested = this.pending.get(frame.requestId);
        this.pending.delete(frame.requestId);
        const acked: RealtimeTopic[] = [];
        const stale: RealtimeTopic[] = [];
        for (const topic of frame.topics) {
          if (!this.states.has(topic) && !requested?.includes(topic)) continue;
          if (!this.desired.has(topic)) {
            stale.push(topic);
            this.states.delete(topic);
            continue;
          }
          this.states.set(topic, 'subscribed');
          acked.push(topic);
        }
        if (stale.length > 0) this.sendInChunks('unsubscribe', stale);
        if (acked.length > 0) {
          events.onTopicStateChange?.();
          events.onSubscribed?.(acked);
        }
        break;
      }
      case 'denied': {
        if (frame.requestId) this.pending.delete(frame.requestId);
        const denied = frame.topics.filter((topic) => this.desired.has(topic));
        for (const topic of denied) this.states.set(topic, 'denied');
        if (denied.length > 0) {
          events.onTopicStateChange?.();
          events.onDenied?.(denied);
        }
        break;
      }
      case 'invalidate':
        events.onInvalidate?.(frame);
        break;
      case 'reauthenticate':
        finish({ type: 'closed', wasReady: true, immediate: true });
        break;
      case 'session-invalidated':
        events.onSessionInvalidated?.();
        finish({ type: 'closed', wasReady: true, immediate: false });
        break;
      case 'email-verified':
        events.onEmailVerified?.();
        finish({ type: 'stop' });
        break;
      case 'unavailable':
        finish({ type: 'closed', wasReady: false, immediate: false });
        break;
      case 'ready':
      case 'pong':
        break;
    }
  }

  private scheduleSync(): void {
    if (!this.sendFrame || this.syncTimer || this.disposed) return;
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = undefined;
      this.flushSync();
    }, 50);
  }

  private flushSync(): void {
    if (!this.sendFrame || this.disposed) return;
    const release: RealtimeTopic[] = [];
    for (const topic of [...this.states.keys()]) {
      if (this.desired.has(topic)) continue;
      this.states.delete(topic);
      release.push(topic);
    }
    const acquire = [...this.desired].filter((topic) => !this.states.has(topic));
    if (release.length > 0) this.sendInChunks('unsubscribe', release);
    if (acquire.length > 0) {
      for (const topic of acquire) this.states.set(topic, 'pending');
      this.sendInChunks('subscribe', acquire);
    }
    if (release.length > 0 || acquire.length > 0) this.options.events.onTopicStateChange?.();
  }

  private sendInChunks(kind: 'subscribe' | 'unsubscribe', topics: RealtimeTopic[]): void {
    const send = this.sendFrame;
    if (!send) return;
    for (let index = 0; index < topics.length; index += SUBSCRIBE_BATCH) {
      const chunk = topics.slice(index, index + SUBSCRIBE_BATCH);
      if (kind === 'unsubscribe') {
        send({ v: 1, type: 'unsubscribe', topics: chunk });
        continue;
      }
      this.requestSeq += 1;
      const requestId = `s${this.requestSeq}`;
      this.pending.set(requestId, chunk);
      send({ v: 1, type: 'subscribe', requestId, topics: chunk });
    }
  }
}
