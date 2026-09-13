'use client';

import type { ApplicationMatchRunResponse } from '@hiresense/types';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, Ban } from 'lucide-react';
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
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { StatusBadge } from '@/components/page/status-badge';
import type { CandidateApplicationDetail } from '@/features/applications/types';
import { ApplicationActivityTimeline } from '@/features/interviews/application-activity-timeline';
import { CandidateInterviewPanel } from '@/features/interviews/interview-panels';
import { ApiError, apiRequest } from '@/lib/api-client';
import {
  MatchResultEmpty,
  MatchResultError,
  MatchResultLoading,
  MatchResultPanel,
} from './match-result-panel';

export function CandidateApplicationResultView({ applicationId }: { applicationId: string }) {
  const [application, setApplication] = useState<CandidateApplicationDetail | null>(null);
  const [result, setResult] = useState<ApplicationMatchRunResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [withdrawing, setWithdrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const nextApplication = await apiRequest<CandidateApplicationDetail>(
          `/api/candidates/me/applications/${applicationId}`,
        );
        if (cancelled) return;
        setApplication(nextApplication);
        try {
          const nextResult = await apiRequest<ApplicationMatchRunResponse>(
            `/api/candidates/me/applications/${applicationId}/matching/current`,
          );
          if (!cancelled) setResult(nextResult);
        } catch (matchError) {
          if (cancelled) return;
          if (matchError instanceof ApiError && matchError.status === 404) setResult(null);
          else throw matchError;
        }
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load the application.',
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [applicationId, reloadKey]);

  function retry() {
    setLoading(true);
    setError(null);
    setReloadKey((value) => value + 1);
  }

  async function withdraw() {
    setWithdrawing(true);
    setError(null);
    try {
      await apiRequest(`/api/candidates/me/applications/${applicationId}/withdraw`, {
        method: 'POST',
      });
      toast.add({ type: 'success', title: 'Application withdrawn' });
      setReloadKey((value) => value + 1);
    } catch (withdrawError) {
      setError(
        withdrawError instanceof Error ? withdrawError.message : 'Unable to withdraw application.',
      );
    } finally {
      setWithdrawing(false);
    }
  }

  if (loading) return <MatchResultLoading />;
  if (error || !application)
    return (
      <div className="space-y-4">
        <MatchResultError message={error ?? 'Application not found.'} onRetry={retry} />
        <Button nativeButton={false} variant="ghost" render={<Link href="/login" />}>
          Sign in with another account
        </Button>
      </div>
    );

  return (
    <div className="space-y-6">
      <Button nativeButton={false} variant="ghost" render={<Link href="/candidate/applications" />}>
        <ArrowLeft />
        Back to applications
      </Button>
      <Card>
        <CardContent className="flex flex-col gap-4 py-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">
              {application.job.company.name}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">
              {application.jobVersion.title}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              CV {application.resumeVersion.resume.name} · v{application.resumeVersion.versionNo} ·
              Applied{' '}
              {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                new Date(application.appliedAt),
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <StatusBadge
              status={application.currentStage.code}
              label={application.currentStage.name}
            />
            {!application.withdrawnAt && !application.currentStage.isTerminal ? (
              <AlertDialog>
                <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
                  <Ban />
                  Withdraw
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Withdraw this application?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This moves the application to a terminal withdrawn state. Recruiters will no
                      longer be able to advance it through the hiring workflow.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={withdrawing}>Keep application</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      disabled={withdrawing}
                      onClick={() => void withdraw()}
                    >
                      {withdrawing ? <Spinner /> : <Ban />}
                      Withdraw application
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </div>
        </CardContent>
      </Card>
      <CandidateInterviewPanel applicationId={applicationId} />
      <ApplicationActivityTimeline
        key={reloadKey}
        endpoint={`/api/candidates/me/applications/${applicationId}/activity`}
      />
      {result ? <MatchResultPanel result={result} audience="candidate" /> : <MatchResultEmpty />}
    </div>
  );
}
