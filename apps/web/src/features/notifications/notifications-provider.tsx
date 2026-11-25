'use client';

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type {
  NotificationItem,
  NotificationsResponse,
  NotificationWorkspace,
} from '@hiresense/types';
import { apiRequest } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

interface NotificationsContextValue {
  unreadTotal: number;
  unreadByWorkspace: Record<NotificationWorkspace, number>;
  latestItems: NotificationItem[];
  asOf: string | null;
  refresh: () => Promise<void>;
  markRead: (id: string) => Promise<{ targetPath: string }>;
  markAllRead: (workspace?: NotificationWorkspace) => Promise<void>;
}

const defaultContext: NotificationsContextValue = {
  unreadTotal: 0,
  unreadByWorkspace: { candidate: 0, recruiter: 0, admin: 0 },
  latestItems: [],
  asOf: null,
  refresh: async () => undefined,
  markRead: async () => ({ targetPath: '' }),
  markAllRead: async () => undefined,
};

const NotificationsContext = createContext<NotificationsContextValue>(defaultContext);

export function useNotifications() {
  return useContext(NotificationsContext);
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [unreadByWorkspace, setUnreadByWorkspace] = useState<Record<NotificationWorkspace, number>>(
    {
      candidate: 0,
      recruiter: 0,
      admin: 0,
    },
  );
  const [latestItems, setLatestItems] = useState<NotificationItem[]>([]);
  const [asOf, setAsOf] = useState<string | null>(null);
  const isFetchingRef = useRef(false);
  const refreshQueuedRef = useRef(false);

  const refresh = useCallback(async () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (isFetchingRef.current) {
      // A read may have completed while an earlier poll was in flight; fetch once more afterwards
      // so the badge always reflects the authoritative server count.
      refreshQueuedRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    try {
      do {
        refreshQueuedRef.current = false;
        try {
          const response = await apiRequest<NotificationsResponse>('/api/notifications?limit=5');
          setUnreadTotal(response.unreadTotal);
          setUnreadByWorkspace(response.unreadByWorkspace);
          setLatestItems(response.items);
          setAsOf(response.asOf);
        } catch {
          // Network/session failure: maintain current unread counts, do not simulate logout
        }
      } while (refreshQueuedRef.current);
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  const markRead = useCallback(
    async (id: string) => {
      const result = await apiRequest<{ readAt: string; targetPath: string }>(
        `/api/notifications/${id}/read`,
        { method: 'POST' },
      );
      setLatestItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, readAt: result.readAt } : item)),
      );
      await refresh();
      return result;
    },
    [refresh],
  );

  const markAllRead = useCallback(
    async (workspace?: NotificationWorkspace) => {
      const cutoff = asOf ?? new Date().toISOString();
      await apiRequest('/api/notifications/read-all', {
        method: 'POST',
        body: JSON.stringify({ workspace, before: cutoff }),
      });
      await refresh();
    },
    [asOf, refresh],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Server-pushed invalidations (and focus/safety sweeps) reload the authoritative snapshot;
  // read/read-all on any tab or device reach the other tabs through the server.
  useRealtimeInvalidation({
    key: 'notifications:me',
    topics: ['me'],
    resources: ['notifications'],
    mode: 'collection',
    refresh: () => refresh(),
  });

  return (
    <NotificationsContext.Provider
      value={{
        unreadTotal,
        unreadByWorkspace,
        latestItems,
        asOf,
        refresh,
        markRead,
        markAllRead,
      }}
    >
      {children}
    </NotificationsContext.Provider>
  );
}
