import { ApiError } from '@/lib/api-client';
import type {
  RealtimeInvalidationOptions,
  RealtimeServerFrame,
  RealtimeSubscription,
  RealtimeTopic,
} from './types';

export type {
  RealtimeInvalidationMode,
  RealtimeInvalidationOptions,
  RealtimeSubscription,
} from './types';

const COALESCE_MS = 250;
const DEDUPE_LIMIT = 256;
const FOCUS_DEDUPE_MS = 1_000;
const ACTIVE_LIVE_MS = 60_000;
const ACTIVE_DEGRADED_MS = 15_000;
const COLLECTION_LIVE_MS = 120_000;
const COLLECTION_DEGRADED_MS = 30_000;
const FAILURE_RETRY_MS = 15_000;
const FAILURE_RETRY_MAX_MS = 120_000;
const FAILURE_RETRY_LIMIT = 3;

type InvalidateFrame = Extract<RealtimeServerFrame, { type: 'invalidate' }>;

/** What the store needs to know about the live connection to choose safety cadences. */
export interface TransportView {
  isLive(topic: RealtimeTopic): boolean;
}

interface Subscriber {
  options: RealtimeInvalidationOptions;
  activeOverride: boolean | undefined;
}

interface Entry {
  key: string;
  /** subscribers[0] owns the refresh callback; all share one REST identity. */
  subscribers: Subscriber[];
  coalesceTimer: number | undefined;
  safetyTimer: number | undefined;
  inflight: AbortController | null;
  dirty: boolean;
  failures: number;
  halted: boolean;
  generation: number;
}

const entries = new Map<string, Entry>();
const dedupe = new Set<string>();
const demandListeners = new Set<() => void>();
let identity: string | null = null;
let transport: TransportView | null = null;
let lastWakeAt = 0;
let deferredWhileHidden = false;
let wakeListenersAttached = false;

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState !== 'visible';
}

function resolveActive(subscriber: Subscriber): boolean {
  if (subscriber.activeOverride !== undefined) return subscriber.activeOverride;
  const { active, mode } = subscriber.options;
  if (typeof active === 'function') return active();
  if (active !== undefined) return active;
  return mode === 'active-run';
}

function entryTopics(entry: Entry): Set<RealtimeTopic> {
  const topics = new Set<RealtimeTopic>();
  for (const subscriber of entry.subscribers) {
    for (const topic of subscriber.options.topics) topics.add(topic);
  }
  return topics;
}

function isEntryLive(entry: Entry): boolean {
  if (!transport) return false;
  const topics = entryTopics(entry);
  if (topics.size === 0) return false;
  for (const topic of topics) {
    if (!transport.isLive(topic)) return false;
  }
  return true;
}

function safetyDelay(entry: Entry): number | null {
  if (entry.halted) return null;
  const live = isEntryLive(entry);
  let base: number | null = null;
  if (entry.subscribers.some(resolveActive)) {
    base = live ? ACTIVE_LIVE_MS : ACTIVE_DEGRADED_MS;
  } else if (entry.subscribers.some((s) => s.options.mode === 'collection')) {
    base = live ? COLLECTION_LIVE_MS : COLLECTION_DEGRADED_MS;
  }
  if (entry.failures === 0) return base;
  // Failed refresh: back off from the cadence; idle on-change keys get a few bounded retries.
  const start = base ?? (entry.failures <= FAILURE_RETRY_LIMIT ? FAILURE_RETRY_MS : null);
  if (start === null) return null;
  return Math.min(start * 2 ** Math.min(entry.failures - 1, 3), FAILURE_RETRY_MAX_MS);
}

function arm(entry: Entry): void {
  clearTimeout(entry.safetyTimer);
  entry.safetyTimer = undefined;
  if (entry.subscribers.length === 0) return;
  const delay = safetyDelay(entry);
  if (delay === null) return;
  entry.safetyTimer = window.setTimeout(() => {
    entry.safetyTimer = undefined;
    request(entry);
  }, delay);
}

function request(entry: Entry): void {
  if (entry.subscribers.length === 0) return;
  if (isHidden()) {
    deferredWhileHidden = true; // Focus/visibility refreshes every key once.
    return;
  }
  if (entry.inflight) {
    entry.dirty = true;
    return;
  }
  if (entry.coalesceTimer !== undefined) return;
  entry.coalesceTimer = window.setTimeout(() => {
    entry.coalesceTimer = undefined;
    void run(entry);
  }, COALESCE_MS);
}

function isTerminalClientError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

async function run(entry: Entry): Promise<void> {
  if (entry.subscribers.length === 0 || entry.inflight) return;
  if (isHidden()) {
    deferredWhileHidden = true;
    return;
  }
  clearTimeout(entry.safetyTimer);
  entry.safetyTimer = undefined;
  entry.dirty = false;
  const controller = new AbortController();
  entry.inflight = controller;
  const generation = entry.generation;
  const owner = entry.subscribers[0];
  let succeeded = false;
  try {
    await owner.options.refresh(controller.signal);
    succeeded = true;
  } catch (error) {
    if (controller.signal.aborted || generation !== entry.generation) return;
    entry.failures += 1;
    if (isTerminalClientError(error)) entry.halted = true;
  } finally {
    if (entry.inflight === controller) entry.inflight = null;
  }
  if (generation !== entry.generation || entry.subscribers.length === 0) return;
  if (succeeded) {
    entry.failures = 0;
    entry.halted = false;
  }
  if (entry.dirty) request(entry);
  arm(entry);
}

function resetEntry(entry: Entry): void {
  entry.generation += 1;
  entry.inflight?.abort();
  entry.inflight = null;
  clearTimeout(entry.coalesceTimer);
  entry.coalesceTimer = undefined;
  clearTimeout(entry.safetyTimer);
  entry.safetyTimer = undefined;
  entry.dirty = false;
  entry.failures = 0;
  entry.halted = false;
}

function onWake(): void {
  if (isHidden()) return;
  const now = Date.now();
  if (!deferredWhileHidden && now - lastWakeAt < FOCUS_DEDUPE_MS) return;
  deferredWhileHidden = false;
  lastWakeAt = now;
  for (const entry of entries.values()) request(entry);
}

function attachWakeListeners(): void {
  if (wakeListenersAttached || typeof window === 'undefined') return;
  wakeListenersAttached = true;
  window.addEventListener('focus', onWake);
  document.addEventListener('visibilitychange', onWake);
}

function detachWakeListeners(): void {
  if (!wakeListenersAttached || typeof window === 'undefined') return;
  wakeListenersAttached = false;
  window.removeEventListener('focus', onWake);
  document.removeEventListener('visibilitychange', onWake);
}

function notifyDemandChange(): void {
  for (const listener of demandListeners) listener();
}

function matches(entry: Entry, frame: InvalidateFrame): boolean {
  return entry.subscribers.some(({ options }) => {
    if (!options.topics.includes(frame.topic)) return false;
    if (!options.resources.includes(frame.resource)) return false;
    return (
      options.entityId === undefined ||
      frame.entityId === undefined ||
      frame.entityId === options.entityId
    );
  });
}

/**
 * Register interest in REST snapshot invalidations. Refcounted per `key`: card + row sharing
 * a key share one scheduler. Events only trigger `refresh`; state is never read from payloads.
 */
export function subscribeInvalidation(options: RealtimeInvalidationOptions): RealtimeSubscription {
  const subscriber: Subscriber = { options, activeOverride: undefined };
  let entry = entries.get(options.key);
  if (!entry) {
    entry = {
      key: options.key,
      subscribers: [],
      coalesceTimer: undefined,
      safetyTimer: undefined,
      inflight: null,
      dirty: false,
      failures: 0,
      halted: false,
      generation: 0,
    };
    entries.set(options.key, entry);
  }
  const owned = entry;
  owned.subscribers.push(subscriber);
  attachWakeListeners();
  notifyDemandChange();
  arm(owned);

  let released = false;
  const unsubscribe = () => {
    if (released) return;
    released = true;
    const index = owned.subscribers.indexOf(subscriber);
    if (index === -1) return;
    owned.subscribers.splice(index, 1);
    if (owned.subscribers.length === 0) {
      resetEntry(owned);
      if (entries.get(owned.key) === owned) entries.delete(owned.key);
      if (entries.size === 0) detachWakeListeners();
    } else if (index === 0) {
      // The refresh owner left: its in-flight request belongs to an unmounted consumer.
      const hadInflight = owned.inflight !== null;
      resetEntry(owned);
      if (hadInflight) request(owned);
      arm(owned);
    } else {
      arm(owned);
    }
    notifyDemandChange();
  };

  return Object.assign(unsubscribe, {
    setActive(active: boolean) {
      if (released) return;
      subscriber.activeOverride = active;
      arm(owned);
    },
    refreshNow() {
      if (released) return;
      request(owned);
    },
  });
}

/** Union of topics currently wanted by consumers. */
export function getDemandedTopics(): Set<RealtimeTopic> {
  const topics = new Set<RealtimeTopic>();
  for (const entry of entries.values()) {
    for (const topic of entryTopics(entry)) topics.add(topic);
  }
  return topics;
}

export function onDemandChange(listener: () => void): () => void {
  demandListeners.add(listener);
  return () => {
    demandListeners.delete(listener);
  };
}

/** Connection manager registers how to tell whether a topic is live. */
export function attachTransport(view: TransportView): () => void {
  transport = view;
  notifyTransportChange();
  return () => {
    if (transport === view) transport = null;
    notifyTransportChange();
  };
}

/** Status/subscription changes alter live-vs-degraded safety cadences. */
export function notifyTransportChange(): void {
  for (const entry of entries.values()) arm(entry);
}

/** Deliver a server invalidation frame, deduped per identity. Returns false for duplicates. */
export function deliverInvalidation(frame: InvalidateFrame): boolean {
  const dedupeKey = `${frame.id}:${frame.topic}`;
  if (dedupe.has(dedupeKey)) return false;
  dedupe.add(dedupeKey);
  if (dedupe.size > DEDUPE_LIMIT) {
    const oldest = dedupe.values().next();
    if (!oldest.done) dedupe.delete(oldest.value);
  }
  for (const entry of entries.values()) {
    if (matches(entry, frame)) request(entry);
  }
  return true;
}

/** Subscribed/denied/reconnect: one REST reconcile for every key touching these topics. */
export function reconcileTopics(topics: readonly RealtimeTopic[]): void {
  const wanted = new Set(topics);
  for (const entry of entries.values()) {
    for (const topic of entryTopics(entry)) {
      if (wanted.has(topic)) {
        request(entry);
        break;
      }
    }
  }
}

/** Identity change (logout/user switch) drops in-flight work, timers and dedupe state. */
export function setInvalidationIdentity(next: string | null): void {
  if (identity === next) return;
  const previous = identity;
  identity = next;
  dedupe.clear();
  if (previous === null) return;
  for (const entry of entries.values()) {
    resetEntry(entry);
    if (next !== null) arm(entry);
  }
}
