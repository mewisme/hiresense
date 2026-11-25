'use client';

import { useTranslations } from 'next-intl';
import type {
  ApplicationMatchRunResponse,
  RecruiterCvJobInsightsView,
  ResumeAnalysisState,
} from '@hiresense/types';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BrainCircuit, ChevronDown } from 'lucide-react';
import { Avatar, AvatarFallback } from '@hiresense/ui/components/avatar';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent } from '@hiresense/ui/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@hiresense/ui/components/collapsible';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { StatusBadge } from '@/components/page/status-badge';
import type { RecruiterApplicationDetail } from '@/features/applications/types';
import { RecordLayout } from '@/components/page/record-layout';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import {
  RecruiterActivityCard,
  RecruiterInterviewsCard,
  RecruiterStageCard,
} from './recruiter-application-progress';
import { RecruiterResumeSection } from '@/features/resume-profile/recruiter-resume-section';
import type { RecruitmentStageOption } from '@/features/recruiter/types';
import { RECRUITER_STAGE_TRANSITIONS } from '@/features/recruiter/stage-transitions';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { ApiError, apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import { CvJobInsightsPanel } from './cv-job-insights-panel';
import {
  MatchResultEmpty,
  MatchResultError,
  MatchResultLoading,
  MatchResultPanel,
} from './match-result-panel';
import { useCvJobInsights } from './use-cv-job-insights';

interface AnalysisRequest {
  controller: AbortController;
  isCurrent: () => boolean;
}

export function RecruiterApplicationResultView(props: {
  companyId: string;
  applicationId: string;
}) {
  return (
    <RecruiterApplicationResultContent
      key={`${props.companyId}:${props.applicationId}`}
      {...props}
    />
  );
}

function RecruiterApplicationResultContent({
  companyId,
  applicationId,
}: {
  companyId: string;
  applicationId: string;
}) {
  const [application, setApplication] = useState<RecruiterApplicationDetail | null>(null);
  const [result, setResult] = useState<ApplicationMatchRunResponse | null>(null);
  const [stages, setStages] = useState<RecruitmentStageOption[]>([]);
  const [nextStageId, setNextStageId] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [changingStage, setChangingStage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeRun, setActiveRun] = useState<{ id: string; status: string } | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [matchWatch, setMatchWatch] = useState<{ baseline: string | null } | null>(null);
  const viewRecorded = useRef(false);
  const generation = useRef(0);
  const analysisController = useRef<AbortController | null>(null);
  const trackedRequest = useRef<{ runId: string; request: AnalysisRequest } | null>(null);
  const trackedRun = useRef<string | null>(null);
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const basePath = `/api/companies/${companyId}/applications/${applicationId}`;
  const insights = useCvJobInsights<RecruiterCvJobInsightsView>({
    readPath: `${basePath}/matching/insights`,
    requestPath: `${basePath}/matching/insights/requests`,
    realtimeKey: `recruiter-application-insights:${companyId}:${applicationId}`,
    realtimeTopics: [`application:${applicationId}`],
    readError: t('insights.loadError'),
    requestError: t('insights.requestError'),
    autoRequest: (view) => view.canRequest,
  });

  useEffect(() => {
    trackedRun.current = null;
    ++generation.current;
    return () => {
      ++generation.current;
      analysisController.current?.abort();
    };
  }, [basePath]);

  useEffect(() => {
    const controller = new AbortController();
    const currentGeneration = generation.current;
    async function load() {
      try {
        const [nextApplication, nextStages] = await Promise.all([
          apiRequest<RecruiterApplicationDetail>(basePath, { signal: controller.signal }),
          apiRequest<RecruitmentStageOption[]>(`/api/companies/${companyId}/recruitment-stages`, {
            signal: controller.signal,
          }),
        ]);
        if (controller.signal.aborted) return;
        setApplication(nextApplication);
        setStages(nextStages);
        if (!viewRecorded.current) {
          viewRecorded.current = true;
          void apiRequest(`${basePath}/view`, { method: 'POST', signal: controller.signal }).catch(
            () => undefined,
          );
        }
        if (trackedRun.current !== null) return;
        try {
          const nextResult = await apiRequest<ApplicationMatchRunResponse>(
            `${basePath}/matching/current`,
            { signal: controller.signal },
          );
          if (
            !controller.signal.aborted &&
            generation.current === currentGeneration &&
            trackedRun.current === null
          )
            setResult(nextResult);
        } catch (matchError) {
          if (
            controller.signal.aborted ||
            generation.current !== currentGeneration ||
            trackedRun.current !== null
          )
            return;
          if (matchError instanceof ApiError && matchError.status === 404) setResult(null);
          else throw matchError;
        }
      } catch (loadError) {
        if (!controller.signal.aborted)
          setError(getUserFacingError(loadError, t('loadApplicationError')));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => {
      controller.abort();
    };
  }, [basePath, companyId, reloadKey]);

  const allowedStages = useMemo(() => {
    if (!application) return [];
    const codes = RECRUITER_STAGE_TRANSITIONS[application.currentStage.code] ?? [];
    return stages.filter((stage) => codes.includes(stage.code));
  }, [application, stages]);

  const selectedStageId = allowedStages.some((stage) => stage.id === nextStageId)
    ? nextStageId
    : (allowedStages[0]?.id ?? '');

  const analysisBusy =
    running || activeRun?.status === 'PENDING' || activeRun?.status === 'PROCESSING';

  const resultInFlight = result?.status === 'PENDING' || result?.status === 'PROCESSING';

  // Application, matching and CV-analysis changes arrive as invalidations; each reloads REST
  // snapshots silently. While a run is tracked only its exact-run snapshot is read, so a stale
  // current run (A) can never replace the run being watched (B). Never posts /view again.
  const awaitingMatch =
    activeRun === null && (matchWatch !== null || result === null || resultInFlight);
  useRealtimeInvalidation({
    key: `recruiter-application:${companyId}:${applicationId}`,
    topics: [`application:${applicationId}`],
    resources: ['applications', 'matching', 'resume-analysis'],
    mode: 'active-run',
    active: !loading && application !== null && (analysisBusy ? !pollError : awaitingMatch),
    enabled: !loading && application !== null,
    refresh: async (signal) => {
      const tracked = trackedRequest.current;
      const watch = matchWatch;
      const refreshApplication = async () => {
        try {
          const next = await apiRequest<RecruiterApplicationDetail>(basePath, { signal });
          if (signal.aborted) return;
          setApplication((previous) =>
            previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
          );
        } catch (refreshError) {
          if (signal.aborted) return;
          if (
            refreshError instanceof ApiError &&
            (refreshError.status === 403 || refreshError.status === 404)
          ) {
            setApplication(null);
            setError(getUserFacingError(refreshError, t('applicationNotFound')));
          }
          throw refreshError;
        }
      };
      const refreshCurrentMatch = async () => {
        try {
          const next = await apiRequest<ApplicationMatchRunResponse>(
            `${basePath}/matching/current`,
            { signal },
          );
          if (signal.aborted || trackedRun.current !== null) return;
          setResult((previous) =>
            previous && previous.id === next.id && previous.status === next.status
              ? previous
              : next,
          );
          const inFlight = next.status === 'PENDING' || next.status === 'PROCESSING';
          if (!inFlight && next.id !== watch?.baseline) setMatchWatch(null);
        } catch (matchError) {
          if (signal.aborted) return;
          // No run yet is a normal state while waiting; anything else goes to the manager.
          if (!(matchError instanceof ApiError && matchError.status === 404)) throw matchError;
        }
      };
      const tasks = [refreshApplication()];
      if (trackedRun.current === null) tasks.push(refreshCurrentMatch());
      else if (tracked && analysisBusy && !pollError && tracked.request.isCurrent())
        tasks.push(fetchTrackedRun(tracked.runId, tracked.request));
      await Promise.all(tasks);
    },
  });

  function handleAnalysisChanged(state: ResumeAnalysisState) {
    setReloadKey((value) => value + 1);
    insights.reload();
    if (state.status === 'SUCCEEDED') setMatchWatch({ baseline: result?.id ?? null });
  }

  function beginAnalysisRequest() {
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    const currentGeneration = ++generation.current;
    return {
      controller,
      isCurrent: () => !controller.signal.aborted && generation.current === currentGeneration,
    };
  }

  // One exact-run snapshot of the run being tracked (B), independent of which run is current.
  // Later updates arrive through the realtime subscription, not a timer.
  async function fetchTrackedRun(runId: string, request: AnalysisRequest) {
    try {
      const next = await apiRequest<ApplicationMatchRunResponse>(
        `${basePath}/matching/runs/${runId}`,
        { signal: request.controller.signal },
      );
      if (!request.isCurrent()) return;
      if (next.id !== runId) throw new Error(t('analysisStatusError'));
      setActiveRun({ id: runId, status: next.status });
      setPollError(null);
      if (next.status === 'SUCCEEDED') {
        setResult(next);
        setRunning(false);
        toast.add({
          type: 'success',
          title: t('analysisComplete'),
          description: t('analysisRefreshed'),
        });
        return;
      }
      if (next.status === 'FAILED') {
        setRunning(false);
        setError(t('analysisFailed'));
      }
    } catch (statusError) {
      if (!request.isCurrent()) return;
      setRunning(false);
      setPollError(getUserFacingError(statusError, t('analysisStatusError')));
    }
  }

  async function runAnalysis() {
    if (analysisBusy) return;
    const request = beginAnalysisRequest();
    trackedRun.current = '';
    if (insights.view?.canRequest) void insights.request();
    setRunning(true);
    setError(null);
    setPollError(null);
    try {
      const next = await apiRequest<{ runId: string; pipeline: string; status: string }>(
        `${basePath}/matching/hybrid-runs`,
        { method: 'POST', signal: request.controller.signal },
      );
      if (!request.isCurrent()) return;
      trackedRun.current = next.runId;
      trackedRequest.current = { runId: next.runId, request };
      setActiveRun({ id: next.runId, status: 'PENDING' });
      await fetchTrackedRun(next.runId, request);
    } catch (runError) {
      if (!request.isCurrent()) return;
      setRunning(false);
      setError(getUserFacingError(runError, t('runAnalysisError')));
    }
  }

  function retryAnalysisStatus() {
    if (!activeRun || running) return;
    const request = beginAnalysisRequest();
    trackedRequest.current = { runId: activeRun.id, request };
    setRunning(true);
    setPollError(null);
    void fetchTrackedRun(activeRun.id, request);
  }

  async function changeStage() {
    if (!selectedStageId) return;
    const rejecting =
      allowedStages.find((stage) => stage.id === selectedStageId)?.code === 'REJECTED';
    setChangingStage(true);
    setError(null);
    try {
      await apiRequest(`${basePath}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({
          stageId: selectedStageId,
          ...(rejecting ? { note: rejectionReason.trim() } : {}),
        }),
      });
      if (rejecting) setRejectionReason('');
      toast.add({ type: 'success', title: t(rejecting ? 'rejectionSent' : 'stageUpdated') });
      setReloadKey((value) => value + 1);
    } catch (stageError) {
      setError(getUserFacingError(stageError, t('changeStageError')));
    } finally {
      setChangingStage(false);
    }
  }

  function retry() {
    setLoading(true);
    setError(null);
    setReloadKey((value) => value + 1);
  }

  if (loading) return <MatchResultLoading />;
  if (!application)
    return (
      <div className="flex flex-col gap-4">
        <MatchResultError message={error ?? t('applicationNotFound')} onRetry={retry} />
        <Button nativeButton={false} variant="ghost" render={<Link href="/login" />}>
          {t('signInAnotherAccount')}
        </Button>
      </div>
    );

  const initials = application.candidate.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  return (
    <div className="flex flex-col gap-6">
      <Button
        nativeButton={false}
        variant="ghost"
        className="self-start"
        render={
          <Link href={`/recruiter/companies/${companyId}/jobs/${application.jobId}/applications`} />
        }
      >
        <ArrowLeft />
        {t('backToApplicants')}
      </Button>
      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="flex min-w-0 items-center gap-4">
            <Avatar>
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-xs font-medium text-muted-foreground">
                {application.company.name} · {application.jobVersion.title}
              </p>
              <h1 className="text-2xl font-semibold tracking-tight">
                {application.candidate.fullName}
              </h1>
              <p className="text-xs text-muted-foreground">
                {application.candidate.headline ?? t('candidateFallback')} ·{' '}
                {t('cvVersion', {
                  name: application.resumeVersion.resume.name,
                  version: format.number(application.resumeVersion.versionNo),
                })}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <StatusBadge
              status={application.currentStage.code}
              label={labels.recruitmentStage(
                application.currentStage.code,
                application.currentStage.name,
              )}
            />
            <Button disabled={analysisBusy} onClick={() => void runAnalysis()}>
              {analysisBusy ? (
                <>
                  <Spinner />
                  {t('running')}
                </>
              ) : (
                <>
                  <BrainCircuit />
                  {result ? t('rerunAnalysis') : t('runAnalysis')}
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
      {error ? <MatchResultError message={error} /> : null}
      {analysisBusy && !pollError ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('analysisInProgress')}
        </p>
      ) : null}
      {pollError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>{t('analysisStatusError')}</span>
            {pollError !== t('analysisStatusError') ? (
              <span className="text-muted-foreground">{pollError}</span>
            ) : null}
            <Button variant="outline" size="sm" disabled={running} onClick={retryAnalysisStatus}>
              {t('retryAnalysisStatus')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <RecordLayout
        main={
          <>
            <CvJobInsightsPanel
              view={insights.view}
              audience="recruiter"
              context="submitted"
              loading={insights.loading}
              loadError={insights.loadError ?? insights.requestError}
              onReload={insights.loadError ? insights.reload : undefined}
              onRequest={insights.view?.canRequest ? () => void insights.request() : undefined}
              requesting={insights.requesting}
            />
            {result ? (
              <Card>
                <CardContent>
                  <Collapsible>
                    <CollapsibleTrigger
                      render={<Button variant="ghost" className="group w-full justify-between" />}
                    >
                      {t('insights.detailedAnalysis')}
                      <ChevronDown aria-hidden className="group-data-[panel-open]:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-4">
                      <MatchResultPanel result={result} />
                    </CollapsibleContent>
                  </Collapsible>
                </CardContent>
              </Card>
            ) : (
              <MatchResultEmpty onRun={analysisBusy ? undefined : () => void runAnalysis()} />
            )}
            <RecruiterResumeSection
              applicationPath={basePath}
              refreshToken={reloadKey}
              onAnalysisChanged={handleAnalysisChanged}
            />
            <RecruiterActivityCard
              companyId={companyId}
              applicationId={applicationId}
              refreshToken={reloadKey}
            />
          </>
        }
        aside={
          <>
            <RecruiterStageCard
              stages={stages}
              currentStage={application.currentStage}
              allowedStages={allowedStages}
              selectedStageId={selectedStageId}
              onSelectStage={setNextStageId}
              rejectionReason={rejectionReason}
              onRejectionReasonChange={setRejectionReason}
              onChangeStage={() => void changeStage()}
              changingStage={changingStage}
            />
            <RecruiterInterviewsCard
              companyId={companyId}
              applicationId={applicationId}
              canManage={!application.currentStage.isTerminal && !application.withdrawnAt}
              refreshToken={reloadKey}
              onUpdated={() => setReloadKey((value) => value + 1)}
            />
          </>
        }
      />
    </div>
  );
}
