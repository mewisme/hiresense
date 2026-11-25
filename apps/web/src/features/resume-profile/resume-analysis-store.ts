'use client';

import type { ResumeAnalysisState } from '@hiresense/types';
import { apiRequest } from '@/lib/api-client';
import {
  subscribeInvalidation,
  type RealtimeInvalidationMode,
  type RealtimeSubscription,
} from '@/lib/realtime/invalidation-store';

/**
 * Module-level store for the CV analysis state of an application, keyed by its
 * analysis endpoint path (which embeds company and application ids).
 *
 * Every control instance for the same application (mobile card + table row,
 * detail page) reads the same entry, so there is exactly one realtime
 * subscription per application. Invalidations (and the manager's focus, reconnect
 * and safety refreshes) trigger a REST snapshot reload; the state is never taken
 * from the event itself.
 */

const MAX_FAILURES = 5;
const APPLICATION_ID_PATTERN = /\/applications\/([^/]+)\/resume\/analysis$/;

export type AnalysisBusy = 'request' | 'adopt' | null;

export interface AnalysisSnapshot {
  state: ResumeAnalysisState | null;
  busy: AnalysisBusy;
}

export interface AnalysisHandler {
  /** Latest `onChanged` of the owning component. */
  getCallback: () => ((state: ResumeAnalysisState) => void) | undefined;
  /** Keep reconciling periodically while idle so other actors' changes are noticed. */
  background: boolean;
}

interface Entry {
  path: string;
  applicationId: string | null;
  snapshot: AnalysisSnapshot;
  seed: ResumeAnalysisState | null;
  listeners: Set<() => void>;
  handlers: Set<AnalysisHandler>;
  refs: number;
  subscription: RealtimeSubscription | null;
  mode: RealtimeInvalidationMode | null;
  controller: AbortController | null;
  epoch: number;
  failures: number;
  /** A refresh arrived while a request/mutation was running and must run afterwards. */
  dirty: boolean;
}

const EMPTY: AnalysisSnapshot = { state: null, busy: null };
const entries = new Map<string, Entry>();

export function isAnalysisInFlight(state: ResumeAnalysisState | null | undefined): boolean {
  return state?.status === 'PENDING' || state?.status === 'PROCESSING';
}

function getEntry(path: string): Entry {
  let entry = entries.get(path);
  if (!entry) {
    entry = {
      path,
      applicationId: APPLICATION_ID_PATTERN.exec(path)?.[1] ?? null,
      snapshot: EMPTY,
      seed: null,
      listeners: new Set(),
      handlers: new Set(),
      refs: 0,
      subscription: null,
      mode: null,
      controller: null,
      epoch: 0,
      failures: 0,
      dirty: false,
    };
    entries.set(path, entry);
  }
  return entry;
}

function maybeDispose(entry: Entry): void {
  if (entry.refs > 0 || entry.listeners.size > 0) return;
  entry.controller?.abort();
  entries.delete(entry.path);
}

function notify(entry: Entry): void {
  for (const listener of [...entry.listeners]) listener();
}

function fireHandlers(entry: Entry, state: ResumeAnalysisState): void {
  const callbacks = new Set<(state: ResumeAnalysisState) => void>();
  for (const handler of entry.handlers) {
    const callback = handler.getCallback();
    if (callback) callbacks.add(callback);
  }
  for (const callback of callbacks) callback(state);
}

function applyState(
  entry: Entry,
  next: ResumeAnalysisState,
  mode: 'seed' | 'remote' | 'force',
): void {
  const prev = entry.snapshot.state;
  entry.snapshot = { ...entry.snapshot, state: next };
  notify(entry);
  syncSubscription(entry);
  if (mode === 'seed') return;
  if (mode === 'force') {
    fireHandlers(entry, next);
    return;
  }
  if (!prev || isAnalysisInFlight(next)) return;
  const changed =
    isAnalysisInFlight(prev) ||
    prev.status !== next.status ||
    prev.profileAvailable !== next.profileAvailable ||
    prev.newerAnalysisAvailable !== next.newerAnalysisAvailable;
  if (changed) fireHandlers(entry, next);
}

function setBusy(entry: Entry, busy: AnalysisBusy): void {
  entry.snapshot = { ...entry.snapshot, busy };
  notify(entry);
}

function wantsBackground(entry: Entry): boolean {
  for (const handler of entry.handlers) if (handler.background) return true;
  return false;
}

/**
 * Safety cadence follows the state: busy while a run is in flight, a slow sweep while an owner
 * wants background reconciliation, otherwise events/focus/reconnect only. After MAX_FAILURES
 * consecutive REST failures the periodic sweep stops; the next event, focus, reconnect or
 * mutation still triggers a refresh and a success restores it.
 */
function desiredMode(entry: Entry): RealtimeInvalidationMode {
  if (entry.failures >= MAX_FAILURES) return 'on-change';
  if (isAnalysisInFlight(entry.snapshot.state)) return 'active-run';
  return wantsBackground(entry) ? 'collection' : 'on-change';
}

function syncSubscription(entry: Entry): void {
  if (entry.refs === 0 || !entry.applicationId) return;
  const mode = desiredMode(entry);
  if (entry.subscription && entry.mode === mode) return;
  const previous = entry.subscription;
  entry.mode = mode;
  // The new subscription is created before the old one is released so the topic stays
  // subscribed (refcounted) across a cadence change.
  const next = subscribeInvalidation({
    key: `resume-analysis:${entry.path}:${mode}`,
    topics: [`application:${entry.applicationId}`],
    resources: ['resume-analysis', 'matching'],
    mode,
    active: mode === 'active-run',
    refresh: (signal) => refetch(entry, signal),
  });
  entry.subscription = next;
  previous?.();
  // Releasing the previous key aborts a refresh running under it, together with any event that
  // arrived meanwhile; schedule one coalesced refresh on the new key so nothing is lost.
  if (previous && entry.controller) next.refreshNow();
}

function flushDirty(entry: Entry): void {
  if (!entry.dirty || entry.snapshot.busy || !entry.subscription) return;
  entry.dirty = false;
  entry.subscription.refreshNow();
}

async function refetch(entry: Entry, external?: AbortSignal): Promise<void> {
  if (entry.controller || entry.snapshot.busy) {
    entry.dirty = true;
    return;
  }
  const controller = new AbortController();
  external?.addEventListener('abort', () => controller.abort(), { once: true });
  const epoch = entry.epoch;
  entry.controller = controller;
  try {
    const value = await apiRequest<ResumeAnalysisState>(entry.path, { signal: controller.signal });
    if (controller.signal.aborted || epoch !== entry.epoch) return;
    entry.failures = 0;
    applyState(entry, value, 'remote');
  } catch (error) {
    if (controller.signal.aborted) return;
    entry.failures += 1;
    // Manager-driven refreshes report failures so it can back off; the seed fetch stays silent.
    if (external) throw error;
  } finally {
    if (entry.controller === controller) entry.controller = null;
    if (!controller.signal.aborted) {
      syncSubscription(entry);
      flushDirty(entry);
    }
  }
}

/** Subscription for `useSyncExternalStore`. */
export function subscribeAnalysis(path: string, listener: () => void): () => void {
  const entry = getEntry(path);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    maybeDispose(entry);
  };
}

export function getAnalysisSnapshot(path: string): AnalysisSnapshot {
  return entries.get(path)?.snapshot ?? EMPTY;
}

export function getServerAnalysisSnapshot(): AnalysisSnapshot {
  return EMPTY;
}

/** Registers a component as an owner of the realtime subscription and change callbacks. */
export function acquireAnalysis(path: string, handler: AnalysisHandler): () => void {
  const entry = getEntry(path);
  entry.refs += 1;
  entry.handlers.add(handler);
  syncSubscription(entry);
  return () => {
    entry.refs -= 1;
    entry.handlers.delete(handler);
    if (entry.refs === 0) {
      entry.subscription?.();
      entry.subscription = null;
      entry.mode = null;
      entry.dirty = false;
    }
    maybeDispose(entry);
  };
}

/**
 * Feeds the state known from a parent (list response). Never fires callbacks:
 * the parent already holds this data. Without a seed the state is fetched once.
 */
export function seedAnalysis(path: string, initial: ResumeAnalysisState | null): void {
  const entry = getEntry(path);
  if (initial) {
    if (entry.seed === initial) return;
    entry.seed = initial;
    entry.failures = 0;
    applyState(entry, initial, 'seed');
    return;
  }
  if (!entry.snapshot.state) void refetch(entry);
}

async function mutate(path: string, action: 'request' | 'adopt'): Promise<void> {
  const entry = getEntry(path);
  if (entry.snapshot.busy) return;
  entry.controller?.abort();
  entry.controller = null;
  entry.epoch += 1;
  setBusy(entry, action);
  try {
    const value = await apiRequest<ResumeAnalysisState>(
      action === 'adopt' ? `${path}/adopt-latest` : path,
      { method: 'POST' },
    );
    entry.epoch += 1;
    entry.failures = 0;
    applyState(entry, value, action === 'adopt' ? 'force' : 'remote');
  } finally {
    setBusy(entry, null);
    syncSubscription(entry);
    flushDirty(entry);
  }
}

/** Starts (or retries) the analysis. Throws on request failure. */
export function requestAnalysis(path: string): Promise<void> {
  return mutate(path, 'request');
}

/** Moves the application onto the newest analysis. Throws on request failure. */
export function adoptLatestAnalysis(path: string): Promise<void> {
  return mutate(path, 'adopt');
}
