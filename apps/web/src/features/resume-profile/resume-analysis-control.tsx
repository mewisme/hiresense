'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { RefreshCw, RotateCw } from 'lucide-react';
import type { ResumeAnalysisState } from '@hiresense/types';
import { Button } from '@hiresense/ui/components/button';
import { Spinner } from '@hiresense/ui/components/spinner';
import { cn } from '@hiresense/ui/lib/utils';
import { StatusBadge } from '@/components/page/status-badge';
import { getUserFacingError } from '@/lib/api-client';
import {
  acquireAnalysis,
  adoptLatestAnalysis,
  getAnalysisSnapshot,
  getServerAnalysisSnapshot,
  isAnalysisInFlight,
  requestAnalysis,
  seedAnalysis,
  subscribeAnalysis,
  type AnalysisHandler,
} from './resume-analysis-store';
import { ResumeAnalysisProgress } from './resume-analysis-progress';

/**
 * Status badge plus start/retry/adopt actions for the CV analysis of an application.
 * The backend state is shared with the candidate (same parse run). Instances for the
 * same application share one store entry, so only one poll loop runs per application.
 */
export function ResumeAnalysisControl({
  analysisPath,
  initial = null,
  onChanged,
  background = true,
  className,
}: {
  /** `/api/companies/:companyId/applications/:applicationId/resume/analysis` */
  analysisPath: string;
  /** State already known from a list response; fetched when omitted. */
  initial?: ResumeAnalysisState | null;
  /**
   * Called once per settled change: an in-flight analysis finishing (success or failure),
   * a change made elsewhere noticed by refetching, or adopting the newest analysis.
   * Stabilize it (useCallback) when several instances for one application are mounted.
   */
  onChanged?: (state: ResumeAnalysisState) => void;
  /** Slowly refetch while idle (and on window focus). Disable for long lists. */
  background?: boolean;
  className?: string;
}) {
  const t = useTranslations('resumeProfile');
  const [error, setError] = useState<string | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => subscribeAnalysis(analysisPath, listener),
    [analysisPath],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => getAnalysisSnapshot(analysisPath),
    getServerAnalysisSnapshot,
  );

  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);
  const handlerRef = useRef<AnalysisHandler>({
    getCallback: () => onChangedRef.current,
    background,
  });
  useEffect(() => {
    handlerRef.current.background = background;
  }, [background]);
  useEffect(() => acquireAnalysis(analysisPath, handlerRef.current), [analysisPath]);
  useEffect(() => seedAnalysis(analysisPath, initial), [analysisPath, initial]);

  const state = snapshot.state ?? initial;
  const busy = snapshot.busy !== null;
  const inFlight = isAnalysisInFlight(state);

  async function run(action: (path: string) => Promise<void>, fallback: string) {
    setError(null);
    try {
      await action(analysisPath);
    } catch (requestError) {
      setError(getUserFacingError(requestError, fallback));
    }
  }

  if (!state) return null;

  const label =
    state.status === 'NOT_STARTED'
      ? t('analysisNotStarted')
      : inFlight
        ? t('analysisRunning')
        : state.status === 'FAILED'
          ? t('analysisFailed')
          : state.profileAvailable
            ? t('analysisReady')
            : t('analysisNoProfile');
  const badgeStatus = inFlight
    ? 'PENDING'
    : state.status === 'FAILED'
      ? 'FAILED'
      : state.status === 'SUCCEEDED'
        ? state.profileAvailable
          ? 'SUCCEEDED'
          : 'PARTIAL'
        : 'DRAFT';
  const actionLabel =
    state.status === 'NOT_STARTED'
      ? t('analysisStart')
      : state.status === 'SUCCEEDED'
        ? t('analysisRedo')
        : t('analysisRetry');

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <span aria-live="polite" className="inline-flex items-center gap-1.5">
        <StatusBadge status={badgeStatus} label={label} />
      </span>
      {inFlight ? (
        <ResumeAnalysisProgress status={state.status} progress={state.progress} compact />
      ) : null}
      {state.canRetry ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={busy}
          onClick={() => void run(requestAnalysis, t('analysisRequestError'))}
        >
          {snapshot.busy === 'request' ? <Spinner /> : <RotateCw />}
          {actionLabel}
        </Button>
      ) : null}
      {state.newerAnalysisAvailable && !inFlight ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-7 px-2 text-xs"
          disabled={busy}
          title={t('analysisAdoptHint')}
          onClick={() => void run(adoptLatestAnalysis, t('analysisAdoptError'))}
        >
          {snapshot.busy === 'adopt' ? <Spinner /> : <RefreshCw />}
          {t('analysisAdoptLatest')}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
