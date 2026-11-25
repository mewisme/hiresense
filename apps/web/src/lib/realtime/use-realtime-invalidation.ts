'use client';

import { useCallback, useEffect, useRef } from 'react';
import {
  subscribeInvalidation,
  type RealtimeInvalidationOptions,
  type RealtimeSubscription,
} from './invalidation-store';

export { subscribeInvalidation };
export type {
  RealtimeInvalidationMode,
  RealtimeInvalidationOptions,
  RealtimeSubscription,
} from './invalidation-store';

function resolveActive(options: RealtimeInvalidationOptions): boolean {
  const { active, mode } = options;
  if (typeof active === 'function') return active();
  if (active !== undefined) return active;
  return mode === 'active-run';
}

/**
 * Component wrapper around subscribeInvalidation. `refresh` is read through a ref, so callers
 * may close over the latest filters/page without resubscribing; the subscription is recreated
 * only when key/topics/resources/entityId/mode change.
 */
export function useRealtimeInvalidation(
  options: RealtimeInvalidationOptions & { enabled?: boolean },
): { refreshNow(): void } {
  const { enabled = true, key, entityId, mode } = options;
  const topicsKey = options.topics.join('|');
  const resourcesKey = options.resources.join('|');
  const latest = useRef(options);
  const subscription = useRef<RealtimeSubscription | null>(null);
  const activeNow = resolveActive(options);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const topics = topicsKey.split('|') as RealtimeInvalidationOptions['topics'];
    const resources = resourcesKey.split('|') as RealtimeInvalidationOptions['resources'];
    const next = subscribeInvalidation({
      key,
      topics: topicsKey === '' ? [] : topics,
      resources: resourcesKey === '' ? [] : resources,
      entityId,
      mode,
      active: resolveActive(latest.current),
      refresh: (signal) => latest.current.refresh(signal),
    });
    subscription.current = next;
    return () => {
      next();
      if (subscription.current === next) subscription.current = null;
    };
  }, [enabled, key, topicsKey, resourcesKey, entityId, mode]);

  useEffect(() => {
    subscription.current?.setActive(activeNow);
  }, [activeNow, enabled, key, topicsKey, resourcesKey, entityId, mode]);

  const refreshNow = useCallback(() => {
    subscription.current?.refreshNow();
  }, []);

  return { refreshNow };
}
