'use client';

import { useEffect, useState } from 'react';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

interface Settled<T> {
  key: string;
  data: T | null;
  error: string | null;
}

/**
 * Loads one JSON resource. `version` re-triggers the request (for example after a save).
 * State is only written from the async callbacks, never synchronously inside the effect.
 */
export function useResumeProfileResource<T>(
  path: string,
  version: string | number,
  fallbackError: string,
) {
  const key = `${path}#${version}`;
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setSettled({ key, data, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setSettled({ key, data: null, error: getUserFacingError(error, fallbackError) });
      });
    return () => controller.abort();
  }, [path, key, fallbackError]);

  const current = settled?.key === key ? settled : null;
  return {
    loading: current === null,
    data: current?.data ?? null,
    error: current?.error ?? null,
  };
}
