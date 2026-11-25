'use client';

import type { CvJobInsightsView } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, Ban, CircleX } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@hiresense/ui/components/alert-dialog';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent } from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { RecordLayout } from '@/components/page/record-layout';
import { StatusBadge } from '@/components/page/status-badge';
import type { CandidateApplicationDetail } from '@/features/applications/types';
import { ApplicationActivityTimeline } from '@/features/interviews/application-activity-timeline';
import { CandidateInterviewPanel } from '@/features/interviews/interview-panels';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { ApiError, apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import { CvJobInsightsPanel } from './cv-job-insights-panel';
import { useCvJobInsights } from './use-cv-job-insights';

export function CandidateApplicationResultView({ applicationId }: { applicationId: string }) {
  const [application, setApplication] = useState<CandidateApplicationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawDialogOpen, setWithdrawDialogOpen] = useState(false);
  const [loadErrorMessage, setLoadErrorMessage] = useState<string | null>(null);
  const [actionErrorMessage, setActionErrorMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const t = useTranslations('matching');
  const tCommon = useTranslations('common');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const insights = useCvJobInsights<CvJobInsightsView>({
    readPath: `/api/candidates/me/applications/${applicationId}/matching/current`,
    requestPath: `/api/candidates/me/applications/${applicationId}/matching/requests`,
    realtimeKey: `candidate-application-insights:${applicationId}`,
    realtimeTopics: [`application:${applicationId}`],
    readError: t('insights.loadError'),
    requestError: t('insights.requestError'),
    autoRequest: true,
  });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const nextApplication = await apiRequest<CandidateApplicationDetail>(
          `/api/candidates/me/applications/${applicationId}`,
        );
        if (!cancelled) {
          setApplication(nextApplication);
          setLoadErrorMessage(null);
        }
      } catch (loadError) {
        if (!cancelled)
          setLoadErrorMessage(getUserFacingError(loadError, t('loadApplicationError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [applicationId, reloadKey, t]);

  // Application and CV-analysis changes arrive as invalidations; each reloads the REST snapshot
  // silently. The matching summary has its own reader (useCvJobInsights) and its own polling.
  useRealtimeInvalidation({
    key: `candidate-application:${applicationId}`,
    topics: [`application:${applicationId}`],
    resources: ['applications', 'resume-analysis'],
    mode: 'active-run',
    active: false,
    enabled: application !== null,
    refresh: async (signal) => {
      try {
        const nextApplication = await apiRequest<CandidateApplicationDetail>(
          `/api/candidates/me/applications/${applicationId}`,
          { signal },
        );
        if (signal.aborted) return;
        setApplication((previous) =>
          previous && JSON.stringify(previous) === JSON.stringify(nextApplication)
            ? previous
            : nextApplication,
        );
        setLoadErrorMessage(null);
      } catch (refreshError) {
        if (signal.aborted) return;
        if (
          refreshError instanceof ApiError &&
          (refreshError.status === 403 || refreshError.status === 404)
        ) {
          // Access was lost or the application is gone: show the existing missing state.
          setApplication(null);
          setLoadErrorMessage(getUserFacingError(refreshError, t('loadApplicationError')));
        }
        // The last good view stays; the manager backs off and retries on the next event/sweep.
        throw refreshError;
      }
    },
  });

  function retry() {
    setLoading(true);
    setLoadErrorMessage(null);
    setReloadKey((value) => value + 1);
  }

  async function withdraw() {
    setWithdrawing(true);
    setActionErrorMessage(null);
    try {
      await apiRequest(`/api/candidates/me/applications/${applicationId}/withdraw`, {
        method: 'POST',
      });
      toast.add({ type: 'success', title: t('applicationWithdrawn') });
      setReloadKey((value) => value + 1);
    } catch (withdrawError) {
      setActionErrorMessage(getUserFacingError(withdrawError, t('withdrawError')));
    } finally {
      setWithdrawing(false);
      // A failed withdraw must surface its alert, which a still-open modal would hide.
      setWithdrawDialogOpen(false);
    }
  }

  if (loading && !application) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-9 w-40" />
        <Card>
          <CardContent className="flex flex-col gap-3 py-6">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-48" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!application) {
    return (
      <div className="flex flex-col gap-4">
        <PageEmptyState
          title={t('applicationNotFound')}
          description={loadErrorMessage ?? t('loadApplicationError')}
        >
          <Button variant="outline" size="sm" onClick={retry}>
            {tCommon('retry')}
          </Button>
          <Button
            nativeButton={false}
            variant="ghost"
            size="sm"
            render={<Link href="/candidate/applications" />}
          >
            {t('backToApplications')}
          </Button>
        </PageEmptyState>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Button nativeButton={false} variant="ghost" render={<Link href="/candidate/applications" />}>
        <ArrowLeft />
        {t('backToApplications')}
      </Button>
      {actionErrorMessage ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{actionErrorMessage}</AlertDescription>
        </Alert>
      ) : null}
      {application.currentStage.code === 'REJECTED' ? (
        <Alert variant="destructive">
          <CircleX />
          <AlertTitle>{t('rejectedTitle')}</AlertTitle>
          <AlertDescription>
            <p>{t('rejectedDescription')}</p>
            {application.rejectionReason ? (
              <p className="mt-2 whitespace-pre-wrap text-foreground">
                <span className="font-medium">{t('rejectionReasonLabel')}: </span>
                {application.rejectionReason}
              </p>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {loadErrorMessage ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{loadErrorMessage}</span>
            <Button variant="outline" size="sm" onClick={retry}>
              {tCommon('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardContent className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">
              {application.job.company.name}
            </p>
            <h1 className="text-display mt-1 text-2xl sm:text-3xl">
              {application.jobVersion.title}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('appliedMeta', {
                name: application.resumeVersion.resume.name,
                version: format.number(application.resumeVersion.versionNo),
                date: format.date(application.appliedAt),
              })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <StatusBadge
              status={application.currentStage.code}
              label={labels.recruitmentStage(
                application.currentStage.code,
                application.currentStage.name,
              )}
            />
            {!application.withdrawnAt && !application.currentStage.isTerminal ? (
              <AlertDialog open={withdrawDialogOpen} onOpenChange={setWithdrawDialogOpen}>
                <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
                  <Ban />
                  {t('withdraw')}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('withdrawTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('withdrawDescription')}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={withdrawing}>
                      {t('keepApplication')}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      disabled={withdrawing}
                      onClick={() => void withdraw()}
                    >
                      {withdrawing ? <Spinner /> : <Ban />}
                      {t('withdrawApplication')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </div>
        </CardContent>
      </Card>
      <RecordLayout
        main={
          <>
            <CvJobInsightsPanel
              view={insights.view}
              audience="candidate"
              context="submitted"
              loading={insights.loading}
              loadError={insights.loadError ?? insights.requestError}
              onReload={insights.loadError ? insights.reload : undefined}
              onRequest={() => void insights.request()}
              requesting={insights.requesting}
            />
            <ApplicationActivityTimeline
              refreshToken={reloadKey}
              endpoint={`/api/candidates/me/applications/${applicationId}/activity`}
            />
          </>
        }
        aside={
          <CandidateInterviewPanel
            applicationId={applicationId}
            refreshToken={reloadKey}
            onUpdated={() => setReloadKey((prev) => prev + 1)}
          />
        }
      />
    </div>
  );
}
