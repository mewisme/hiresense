'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type {
  RealtimeVerificationStatusResponse,
  RealtimeVerificationTicketResponse,
  VerificationWatch,
} from '@hiresense/types';
import { ApiError, getAuthSession, publicApiRequest, subscribeAuthSession } from '@/lib/api-client';
import { readRealtimeUrl, RealtimeSession, type TicketResult } from './client';

const STATUS_DEGRADED_MS = 30_000;
const STATUS_LIVE_SWEEP_MS = 120_000;
const FOCUS_DEDUPE_MS = 1_000;
const MAX_TIMER_MS = 2_147_483_647;

interface WatcherOptions {
  capability: string;
  expiresAt: string;
  onVerified: () => void;
}

function isHidden(): boolean {
  return document.visibilityState !== 'visible';
}

/**
 * One restricted socket (authenticate -> ready -> `email-verified`) plus REST status polling.
 * The socket never subscribes to domain topics; REST is the source of truth and the fallback.
 */
function startWatcher({ capability, expiresAt, onVerified }: WatcherOptions): () => void {
  const life = new AbortController();
  const body = JSON.stringify({ capability });
  let done = false;
  let live = false;
  let inFlight = false;
  let rerun = false;
  let statusTimer: number | undefined;
  const expiry: { timer?: number } = {};
  let lastWakeAt = 0;

  const stop = (verified: boolean) => {
    if (done) return;
    done = true;
    clearTimeout(statusTimer);
    clearTimeout(expiry.timer);
    window.removeEventListener('focus', onWake);
    document.removeEventListener('visibilitychange', onWake);
    life.abort();
    session?.dispose();
    if (verified) onVerified();
  };

  const scheduleStatus = () => {
    clearTimeout(statusTimer);
    if (done) return;
    statusTimer = window.setTimeout(
      () => {
        // Hidden tabs wait: focus/visibility triggers an immediate check.
        if (!isHidden()) void checkStatus();
      },
      live ? STATUS_LIVE_SWEEP_MS : STATUS_DEGRADED_MS,
    );
  };

  const checkStatus = async (): Promise<void> => {
    if (done) return;
    if (inFlight) {
      rerun = true;
      return;
    }
    inFlight = true;
    let verified = false;
    let expired = false;
    try {
      const response = await publicApiRequest<RealtimeVerificationStatusResponse>(
        '/api/realtime/verification/status',
        { method: 'POST', body, signal: life.signal },
      );
      verified = response?.status === 'VERIFIED';
    } catch (error) {
      // 401 is final (unknown/expired capability or disabled user); anything else retries.
      expired = error instanceof ApiError && error.status === 401;
    } finally {
      inFlight = false;
    }
    if (done) return;
    if (verified) {
      stop(true);
      return;
    }
    if (expired) {
      stop(false);
      return;
    }
    if (rerun) {
      rerun = false;
      void checkStatus();
      return;
    }
    scheduleStatus();
  };

  function onWake() {
    if (isHidden()) return;
    const now = Date.now();
    if (now - lastWakeAt < FOCUS_DEDUPE_MS) return;
    lastWakeAt = now;
    void checkStatus();
  }

  const acquireTicket = async (signal: AbortSignal): Promise<TicketResult> => {
    try {
      const response = await publicApiRequest<RealtimeVerificationTicketResponse>(
        '/api/realtime/verification/tickets',
        { method: 'POST', body, signal },
      );
      if (response?.state === 'verified') {
        stop(true);
        return { kind: 'stop' };
      }
      if (response?.state === 'pending' && typeof response.ticket === 'string') {
        return { kind: 'ticket', ticket: response.ticket };
      }
      throw new Error('Invalid verification ticket response');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        stop(false);
        return { kind: 'stop' };
      }
      throw error;
    }
  };

  const url = readRealtimeUrl();
  const session: RealtimeSession | null = url
    ? new RealtimeSession({
        url,
        acquireTicket,
        events: {
          onStatus: (status) => {
            const next = status === 'ready';
            if (next === live) return;
            live = next;
            scheduleStatus();
          },
          // Covers a verification that landed before (re)connect.
          onReady: () => void checkStatus(),
          onEmailVerified: () => stop(true),
        },
      })
    : null;

  const remaining = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) {
    done = true;
    return () => undefined;
  }
  expiry.timer = window.setTimeout(() => stop(false), Math.min(remaining, MAX_TIMER_MS));
  window.addEventListener('focus', onWake);
  document.addEventListener('visibilitychange', onWake);
  session?.start();
  void checkStatus();
  return () => stop(false);
}

function hasSession(): boolean {
  return getAuthSession() !== null;
}

function noSessionOnServer(): boolean {
  return false;
}

/**
 * Wait for a pending email verification. `watch` lives only in the caller's memory; the hook
 * disposes on unmount, on capability change, or once an authenticated session exists.
 */
export function useEmailVerificationWatch({
  watch,
  onVerified,
}: {
  watch: VerificationWatch | null;
  onVerified: () => void;
}): void {
  const authenticated = useSyncExternalStore(subscribeAuthSession, hasSession, noSessionOnServer);
  const onVerifiedRef = useRef(onVerified);
  const capability = watch?.capability ?? null;
  const expiresAt = watch?.expiresAt ?? null;

  useEffect(() => {
    onVerifiedRef.current = onVerified;
  });

  useEffect(() => {
    if (!capability || !expiresAt || authenticated) return undefined;
    return startWatcher({
      capability,
      expiresAt,
      onVerified: () => onVerifiedRef.current(),
    });
  }, [capability, expiresAt, authenticated]);
}
