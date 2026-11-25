'use client';

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { RealtimeTicketResponse } from '@hiresense/types';
import {
  ApiError,
  apiRequest,
  fetchMe,
  getAuthSession,
  subscribeAuthSession,
} from '@/lib/api-client';
import { readRealtimeUrl, RealtimeSession, type TicketResult } from './client';
import {
  attachTransport,
  deliverInvalidation,
  getDemandedTopics,
  notifyTransportChange,
  onDemandChange,
  reconcileTopics,
  setInvalidationIdentity,
} from './invalidation-store';
import type { RealtimeStatus, RealtimeTopic } from './types';

export interface RealtimeState {
  status: RealtimeStatus;
}

const IDLE_STATE: RealtimeState = { status: 'idle' };
let state: RealtimeState = IDLE_STATE;
const stateListeners = new Set<() => void>();

function publishStatus(status: RealtimeStatus): void {
  if (state.status === status) return;
  state = status === 'idle' ? IDLE_STATE : { status };
  for (const listener of stateListeners) listener();
}

function subscribeState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function getState(): RealtimeState {
  return state;
}

function getServerState(): RealtimeState {
  return IDLE_STATE;
}

function currentUserId(): string | null {
  return getAuthSession()?.user.id ?? null;
}

function noUserOnServer(): null {
  return null;
}

export function useRealtimeState(): RealtimeState {
  return useSyncExternalStore(subscribeState, getState, getServerState);
}

async function acquireTicket(signal: AbortSignal): Promise<TicketResult> {
  try {
    const response = await apiRequest<RealtimeTicketResponse>('/api/realtime/tickets', {
      method: 'POST',
      signal,
    });
    if (!response || typeof response.ticket !== 'string' || response.ticket === '') {
      throw new Error('Invalid realtime ticket response');
    }
    return { kind: 'ticket', ticket: response.ticket };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      // apiRequest already attempted a refresh. Only a REST-confirmed 401 ends the session.
      const session = await fetchMe({ force: true }).catch(() => getAuthSession());
      if (!session) return { kind: 'stop' };
    }
    throw error;
  }
}

async function verifySession(): Promise<void> {
  try {
    await fetchMe({ force: true });
  } catch {
    // 5xx/network is "unavailable", never a logout; the socket stays degraded and REST polls.
  }
}

function withMe(topics: Set<RealtimeTopic>): Set<RealtimeTopic> {
  topics.add('me');
  return topics;
}

/**
 * Owns the single authenticated realtime socket for this tab. Mounted once in the root layout;
 * does nothing (and makes no requests) for anonymous visitors. Consumers never touch the
 * socket: they use useRealtimeInvalidation / subscribeInvalidation.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  // Not useAuthSession(): that bootstraps /api/auth/me, which anonymous pages must not trigger.
  const userId = useSyncExternalStore(subscribeAuthSession, currentUserId, noUserOnServer);

  useEffect(() => {
    setInvalidationIdentity(userId);
    if (!userId) {
      publishStatus('idle');
      return undefined;
    }
    const url = readRealtimeUrl();
    if (!url) {
      publishStatus('disabled');
      return () => publishStatus('idle');
    }

    let connectedBefore = false;
    const session: RealtimeSession = new RealtimeSession({
      url,
      acquireTicket,
      events: {
        onStatus: (status) => {
          publishStatus(status);
          notifyTransportChange();
        },
        // After a reconnect an access event may have been missed: re-verify identity once.
        onReady: () => {
          if (connectedBefore) void verifySession();
          connectedBefore = true;
        },
        onTopicStateChange: notifyTransportChange,
        onSubscribed: reconcileTopics,
        onDenied: reconcileTopics,
        onInvalidate: (frame) => {
          // The shell is the permanent owner of `me`: access changes refresh identity/workspaces.
          if (!deliverInvalidation(frame)) return;
          if (frame.topic === 'me' && frame.resource === 'access') {
            session.retryDenied();
            void verifySession();
          }
        },
        onSessionInvalidated: () => {
          void verifySession();
        },
      },
    });

    const detachTransport = attachTransport({
      isLive: (topic) => session.status === 'ready' && session.topicState(topic) === 'subscribed',
    });
    const stopDemand = onDemandChange(() => session.setTopics(withMe(getDemandedTopics())));
    session.setTopics(withMe(getDemandedTopics()));
    session.start();

    return () => {
      stopDemand();
      detachTransport();
      session.dispose();
      publishStatus('idle');
    };
  }, [userId]);

  return <>{children}</>;
}
