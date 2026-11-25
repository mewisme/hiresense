'use client';

import type { CvJobInsightsView } from '@hiresense/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import {
  useRealtimeInvalidation,
  type RealtimeInvalidationOptions,
} from '@/lib/realtime/use-realtime-invalidation';

interface Options<T> {
  /** GET endpoint; null disables reading. A different value discards all state at once. */
  readPath: string | null;
  /** POST endpoint; null when the viewer may not request an assessment. */
  requestPath: string | null;
  requestBody?: unknown;
  realtimeKey: string;
  realtimeTopics: RealtimeInvalidationOptions['topics'];
  readError: string;
  requestError: string;
  /** Issue one idempotent POST when the status read says NOT_REQUESTED. */
  autoRequest?: boolean | ((view: T) => boolean);
}

const IN_FLIGHT: readonly string[] = ['PENDING', 'PROCESSING', 'WAITING_FOR_CV'];

/**
 * Reads the shared CV–JD insights and (only on request) starts them. State is keyed by
 * readPath: switching CV or application drops the old view immediately and ignores any late
 * response from the previous key. GET never starts work; a failed POST is never retried here.
 */
export function useCvJobInsights<T extends CvJobInsightsView>(options: Options<T>) {
  const { readPath, requestPath, requestBody, realtimeKey, realtimeTopics } = options;
  const [state, setState] = useState<{
    path: string | null;
    view: T | null;
    loadError: string | null;
    requestError: string | null;
    requesting: boolean;
  }>({ path: readPath, view: null, loadError: null, requestError: null, requesting: false });
  const [reloadKey, setReloadKey] = useState(0);
  const latest = useRef(options);
  const autoRequested = useRef<string | null>(null);
  const requestToken = useRef(0);

  useEffect(() => {
    latest.current = options;
  });

  // Reset synchronously when the key changes so CV A is never rendered for CV B.
  const current = state.path === readPath ? state : null;
  const view = current?.view ?? null;
  const loadError = current?.loadError ?? null;
  const requestError = current?.requestError ?? null;
  const requesting = current?.requesting ?? false;
  const loading =
    readPath !== null &&
    (current === null || (current.view === null && current.loadError === null));

  useEffect(() => {
    requestToken.current += 1;
    if (readPath === null) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    setState({
      path: readPath,
      view: null,
      loadError: null,
      requestError: null,
      requesting: false,
    });
    apiRequest<T>(readPath, { signal: controller.signal })
      .then((next) => {
        if (cancelled) return;
        setState((previous) =>
          previous.path === readPath ? { ...previous, view: next, loadError: null } : previous,
        );
      })
      .catch((error: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setState((previous) =>
          previous.path === readPath
            ? { ...previous, loadError: getUserFacingError(error, latest.current.readError) }
            : previous,
        );
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [readPath, reloadKey]);

  const request = useCallback(async () => {
    const { requestPath: path, requestBody: body } = latest.current;
    if (!path || !readPath) return;
    const token = ++requestToken.current;
    setState((previous) =>
      previous.path === readPath ? { ...previous, requesting: true, requestError: null } : previous,
    );
    try {
      const next = await apiRequest<T>(path, {
        method: 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (token !== requestToken.current) return;
      setState((previous) =>
        previous.path === readPath
          ? { ...previous, view: next, loadError: null, requesting: false }
          : previous,
      );
    } catch (error) {
      if (token !== requestToken.current) return;
      setState((previous) =>
        previous.path === readPath
          ? {
              ...previous,
              requesting: false,
              requestError: getUserFacingError(error, latest.current.requestError),
            }
          : previous,
      );
    }
  }, [readPath]);

  useEffect(() => {
    const auto = options.autoRequest;
    if (!auto || !requestPath || !view || view.status !== 'NOT_REQUESTED') return;
    if (typeof auto === 'function' && !auto(view)) return;
    if (autoRequested.current === readPath) return;
    autoRequested.current = readPath;
    void request();
  }, [options.autoRequest, requestPath, view, readPath, request]);

  useRealtimeInvalidation({
    key: realtimeKey,
    topics: realtimeTopics,
    resources: ['applications', 'matching', 'resume-analysis'],
    mode: 'active-run',
    active: view !== null && IN_FLIGHT.includes(view.status),
    enabled: readPath !== null,
    refresh: async (signal) => {
      if (!readPath) return;
      const next = await apiRequest<T>(readPath, { signal });
      if (signal.aborted) return;
      setState((previous) =>
        previous.path === readPath ? { ...previous, view: next, loadError: null } : previous,
      );
    },
  });

  const reload = useCallback(() => setReloadKey((value) => value + 1), []);

  return { view, loading, loadError, requestError, requesting, request, reload };
}
