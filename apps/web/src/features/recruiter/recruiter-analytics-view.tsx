'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, ArrowRight, BriefcaseBusiness, Clock3, Gauge, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { MetricCard } from '@/components/page/metric-card';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from '@/components/reui/frame';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@hiresense/ui/components/chart';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { PageHeader } from '@/components/page/page-header';
import type { RecruiterAnalyticsResponse } from '@/features/recruiter/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

const WINDOWS = [7, 30, 90] as const;
const SCORE_LABELS: Record<string, string> = {
  LOW: '0-39',
  MEDIUM: '40-59',
  HIGH: '60-79',
  VERY_HIGH: '80-100',
};

export function RecruiterAnalyticsView({ companyId }: { companyId: string }) {
  const t = useTranslations('recruiter');
  const commonT = useTranslations('common');
  const tDomain = useTranslations('domain');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  function formatDateWith(value: string | null, tz: string) {
    if (!value) return t('none');
    return format.date(value, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
  }
  function durationWith(hours: number | null) {
    if (hours == null) return t('notEnoughData');
    if (hours < 24)
      return t('durationHours', {
        value: format.number(hours, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
      });
    return t('durationDays', {
      value: format.number(hours / 24, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    });
  }
  const router = useRouter();
  const [days, setDays] = useState(30);
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [result, setResult] = useState<{
    key: string;
    analytics: RecruiterAnalyticsResponse | null;
    error: string | null;
  } | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const requestKey = `${companyId}\u0000${days}\u0000${timezone}\u0000${reload}`;
  const activeResult = result?.key === requestKey ? result : null;
  const analytics = activeResult?.analytics ?? null;
  const loading = activeResult === null && authError === null;
  const error = authError ?? activeResult?.error ?? null;

  useEffect(() => {
    let cancelled = false;
    async function checkAuth() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
        }
      } catch (loadError) {
        if (!cancelled) {
          setAuthError(getUserFacingError(loadError, t('analyticsLoadError')));
        }
      }
    }
    void checkAuth();
    return () => {
      cancelled = true;
    };
  }, [router, t, reload]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) return;
        const params = new URLSearchParams({ days: String(days), timezone });
        const analyticsResult = await apiRequest<RecruiterAnalyticsResponse>(
          `/api/companies/${companyId}/analytics?${params}`,
        );
        if (!cancelled) setResult({ key: requestKey, analytics: analyticsResult, error: null });
      } catch (loadError) {
        if (!cancelled) {
          setResult({
            key: requestKey,
            analytics: null,
            error: getUserFacingError(loadError, t('analyticsLoadError')),
          });
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, days, timezone, requestKey, t]);

  const failedOperations = useMemo(
    () => analytics?.processingFailures.reduce((total, item) => total + item.failedCount, 0) ?? 0,
    [analytics],
  );
  const jobsHref = `/recruiter/companies/${companyId}/jobs`;
  const retry = () => {
    setAuthError(null);
    setResult(null);
    setReload((current) => current + 1);
  };

  const stageColumns: AppDataGridColumn<RecruiterAnalyticsResponse['stages'][number]>[] = [
    {
      id: 'stage',
      header: t('stage'),
      size: 240,
      cell: ({ row }) => (
        <span className="font-medium">
          {labels.recruitmentStage(row.original.code, row.original.name)}
        </span>
      ),
    },
    {
      id: 'current',
      header: () => <div className="w-full text-right">{t('current')}</div>,
      size: 110,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums">
          {format.number(row.original.currentCount)}
        </div>
      ),
    },
    {
      id: 'reached',
      header: () => <div className="w-full text-right">{t('reached')}</div>,
      size: 110,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums">
          {format.number(row.original.reachedCount)}
        </div>
      ),
    },
    {
      id: 'cohortReach',
      header: () => <div className="w-full text-right">{t('cohortReach')}</div>,
      size: 140,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums">
          {t('percent', {
            value: format.number(row.original.conversionRate, {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }),
          })}
        </div>
      ),
    },
    {
      id: 'medianTime',
      header: () => <div className="w-full text-right">{t('medianTime')}</div>,
      size: 140,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums">
          {durationWith(row.original.medianTimeToStageHours)}
        </div>
      ),
    },
  ];
  const failureColumns: AppDataGridColumn<
    RecruiterAnalyticsResponse['processingFailures'][number]
  >[] = [
    {
      id: 'operation',
      header: t('operation'),
      size: 240,
      cell: ({ row }) => (
        <span>
          {row.original.operation === 'JOB_INTELLIGENCE'
            ? t('jobIntelligence')
            : t('candidateMatching')}
        </span>
      ),
    },
    {
      id: 'failures',
      header: () => <div className="w-full text-right">{t('failures')}</div>,
      size: 120,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums">
          {format.number(row.original.failedCount)}
        </div>
      ),
    },
    {
      id: 'latestFailure',
      header: () => <div className="w-full text-right">{t('latestFailure')}</div>,
      size: 220,
      cell: ({ row }) => (
        <div className="w-full text-right tabular-nums text-muted-foreground">
          {analytics
            ? formatDateWith(row.original.latestFailureAt, analytics.window.timezone)
            : null}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('analyticsTitle')}
        description={t('analyticsDescription')}
        action={
          <div className="grid w-full gap-2 sm:flex sm:w-auto sm:items-center">
            <Select value={String(days)} onValueChange={(value) => value && setDays(Number(value))}>
              <SelectTrigger aria-label={t('analyticsWindow')} className="w-full sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WINDOWS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {t('lastDays', { count: format.number(value) })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button nativeButton={false} variant="outline" render={<Link href={jobsHref} />}>
              <BriefcaseBusiness />
              {t('manageJobs')}
            </Button>
          </div>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('analyticsLoadErrorTitle')}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            {error}
            <Button variant="outline" size="sm" onClick={retry}>
              {commonT('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-28" />
            ))}
          </div>
          <Skeleton className="h-80" />
          <Skeleton className="h-72" />
        </div>
      ) : null}
      {!loading && analytics ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label={t('activeJobs')}
              value={format.number(analytics.summary.activeJobs)}
              caption={t('activeJobsDescription', {
                count: format.number(analytics.summary.expiringSoonJobs),
              })}
              icon={BriefcaseBusiness}
              href={jobsHref}
            />
            <MetricCard
              label={t('applicationsReceived')}
              value={format.number(analytics.summary.applicationsReceived)}
              caption={t('applicationsReceivedDescription')}
              icon={Users}
              href={jobsHref}
            />
            <MetricCard
              label={t('hiresCompleted')}
              value={format.number(analytics.summary.hiresCompleted)}
              caption={t('hiresCompletedDescription', {
                duration: durationWith(analytics.summary.medianTimeToHireHours),
              })}
              icon={Clock3}
              href={jobsHref}
            />
            <MetricCard
              label={t('processingFailures')}
              value={format.number(failedOperations)}
              caption={t('processingFailuresDescription')}
              icon={AlertTriangle}
              href={jobsHref}
            />
          </div>

          <Frame>
            <FrameHeader>
              <FrameTitle>{t('pipelineStages')}</FrameTitle>
              <FrameDescription>{t('pipelineStagesDescription')}</FrameDescription>
            </FrameHeader>
            <FramePanel className="p-0">
              <AppDataGrid
                columns={stageColumns}
                data={analytics.stages}
                getRowId={(row) => row.id}
                loading={false}
                minWidth={640}
                empty={<PageEmptyState title={t('dashNoData')} />}
              />
            </FramePanel>
          </Frame>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="size-4" />
                  {t('matchCoverage')}
                </CardTitle>
                <CardDescription>
                  {t('matchCoverageDescription', {
                    analyzed: format.number(analytics.matchScores.analyzedCount),
                    unscored: format.number(analytics.matchScores.unscoredCount),
                  })}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ChartContainer config={{ count: { label: 'Count', color: 'var(--chart-1)' } }}>
                  <BarChart
                    data={analytics.matchScores.bands.map((b) => ({
                      label: SCORE_LABELS[b.code] ?? tDomain('unknown'),
                      count: b.count,
                    }))}
                    layout="vertical"
                  >
                    <CartesianGrid horizontal={false} />
                    <YAxis
                      type="category"
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      width={64}
                    />
                    <XAxis type="number" allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="count" fill="var(--chart-1)" radius={4} />
                  </BarChart>
                </ChartContainer>
                <Button
                  nativeButton={false}
                  variant="outline"
                  size="sm"
                  render={<Link href={jobsHref} />}
                >
                  {t('openJobs')}
                  <ArrowRight />
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t('commonMissingRequirements')}</CardTitle>
                <CardDescription>{t('commonMissingRequirementsDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                {analytics.commonMissingRequirements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noMissingRequirements')}</p>
                ) : (
                  <ul className="flex flex-col divide-y">
                    {analytics.commonMissingRequirements.map((item) => (
                      <li
                        key={item.skillId}
                        className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                      >
                        <Badge variant="outline">{item.name}</Badge>
                        <span className="text-sm tabular-nums">
                          {t('applicationsCount', { count: format.number(item.applicationCount) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Frame>
            <FrameHeader>
              <FrameTitle>{t('processingReliability')}</FrameTitle>
              <FrameDescription>{t('processingReliabilityDescription')}</FrameDescription>
            </FrameHeader>
            <FramePanel className="p-0">
              <AppDataGrid
                columns={failureColumns}
                data={analytics.processingFailures}
                getRowId={(row) => row.operation}
                loading={false}
                minWidth={520}
                empty={<PageEmptyState title={t('dashNoData')} />}
              />
            </FramePanel>
          </Frame>

          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
            <span>
              {t('analyticsWindowFooter', {
                days: format.number(analytics.window.days),
                timezone: analytics.window.timezone,
              })}
            </span>
            <span>
              {t('generatedAt', {
                date: formatDateWith(analytics.generatedAt, analytics.window.timezone),
              })}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
