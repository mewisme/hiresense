'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, BriefcaseBusiness, Clock3, Gauge, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { PageHeader } from '@/components/page/page-header';
import type { RecruiterAnalyticsResponse } from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

const WINDOWS = [7, 30, 90] as const;
const SCORE_LABELS: Record<string, string> = {
  LOW: '0-39',
  MEDIUM: '40-59',
  HIGH: '60-79',
  VERY_HIGH: '80-100',
};

function duration(hours: number | null) {
  if (hours == null) return 'Not enough data';
  if (hours < 24) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

function formatDate(value: string | null, timezone: string) {
  if (!value) return 'None';
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function SummaryCard({
  title,
  value,
  description,
  icon: Icon,
  href,
  action,
}: {
  title: string;
  value: string | number;
  description: string;
  icon: typeof Users;
  href: string;
  action: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
        <CardAction>
          <Icon className="size-4 text-muted-foreground" />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">{description}</p>
        <Button nativeButton={false} size="sm" variant="outline" render={<Link href={href} />}>
          {action}
          <ArrowRight />
        </Button>
      </CardContent>
    </Card>
  );
}

export function RecruiterAnalyticsView({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [days, setDays] = useState(30);
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [analytics, setAnalytics] = useState<RecruiterAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) {
      router.replace('/login');
      return;
    }
  }, [router]);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ days: String(days), timezone });
        const result = await apiRequest<RecruiterAnalyticsResponse>(
          `/api/companies/${companyId}/analytics?${params}`,
        );
        if (!cancelled) setAnalytics(result);
      } catch (loadError) {
        if (!cancelled) {
          setAnalytics(null);
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load recruiting analytics.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, days, timezone]);

  const failedOperations = useMemo(
    () => analytics?.processingFailures.reduce((total, item) => total + item.failedCount, 0) ?? 0,
    [analytics],
  );
  const maxScoreBand = Math.max(
    1,
    ...(analytics?.matchScores.bands.map((band) => band.count) ?? [1]),
  );
  const jobsHref = `/recruiter/companies/${companyId}/jobs`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recruiting analytics"
        description="Company-scoped signals for pipeline prioritization, job maintenance, analysis coverage, and operational follow-up. No candidate identity is exposed in this view."
        action={
          <div className="grid w-full gap-2 sm:flex sm:w-auto sm:items-center">
            <Select value={String(days)} onValueChange={(value) => value && setDays(Number(value))}>
              <SelectTrigger aria-label="Analytics window" className="w-full sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WINDOWS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    Last {value} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button nativeButton={false} variant="outline" render={<Link href={jobsHref} />}>
              <BriefcaseBusiness />
              Manage jobs
            </Button>
          </div>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load analytics</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-40" />
            ))}
          </div>
          <Skeleton className="h-80" />
          <Skeleton className="h-72" />
        </div>
      ) : null}
      {!loading && analytics ? (
        <>
          <div className="grid gap-4 lg:grid-cols-4">
            <SummaryCard
              title="Active jobs"
              value={analytics.summary.activeJobs}
              description={`${analytics.summary.expiringSoonJobs} expire within 7 days. Keep visibility and deadlines current.`}
              icon={BriefcaseBusiness}
              href={jobsHref}
              action="Review jobs"
            />
            <SummaryCard
              title="Applications received"
              value={analytics.summary.applicationsReceived}
              description="Use stage distribution below to identify where the current application cohort is accumulating."
              icon={Users}
              href={jobsHref}
              action="Review pipelines"
            />
            <SummaryCard
              title="Hires completed"
              value={analytics.summary.hiresCompleted}
              description={`Median time to hire: ${duration(analytics.summary.medianTimeToHireHours)}.`}
              icon={Clock3}
              href={jobsHref}
              action="Review hiring flow"
            />
            <SummaryCard
              title="Processing failures"
              value={failedOperations}
              description="Failed job-intelligence or matching runs in the selected window need explicit recruiter retry or investigation."
              icon={AlertTriangle}
              href={jobsHref}
              action="Inspect jobs"
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Pipeline stages</CardTitle>
              <CardDescription>
                Current position and stage reach for applications received in this calendar window.
                Use this to spot stage bottlenecks before reviewing individual jobs.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-hidden rounded-md border p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stage</TableHead>
                    <TableHead className="text-right">Current</TableHead>
                    <TableHead className="text-right">Reached</TableHead>
                    <TableHead className="text-right">Cohort reach</TableHead>
                    <TableHead className="text-right">Median time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {analytics.stages.map((stage) => (
                    <TableRow key={stage.id}>
                      <TableCell>
                        <div className="font-medium">{stage.name}</div>
                        <div className="text-xs text-muted-foreground">{stage.code}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {stage.currentCount}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {stage.reachedCount}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {stage.conversionRate.toFixed(1)}%
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {duration(stage.medianTimeToStageHours)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="size-4" />
                  Match analysis coverage
                </CardTitle>
                <CardDescription>
                  {analytics.matchScores.analyzedCount} applications have current Hybrid V2 scores;{' '}
                  {analytics.matchScores.unscoredCount} do not. Use the distribution to decide
                  whether score-based prioritization is sufficiently covered.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {analytics.matchScores.bands.map((band) => (
                  <div
                    key={band.code}
                    className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3 text-sm"
                  >
                    <span>{SCORE_LABELS[band.code]}</span>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-foreground"
                        style={{
                          width: `${Math.max(0, Math.min(100, (band.count / maxScoreBand) * 100))}%`,
                        }}
                      />
                    </div>
                    <span className="text-right tabular-nums">{band.count}</span>
                  </div>
                ))}
                <Button
                  nativeButton={false}
                  variant="outline"
                  size="sm"
                  render={<Link href={jobsHref} />}
                >
                  Open jobs
                  <ArrowRight />
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Common missing requirements</CardTitle>
                <CardDescription>
                  Required skills most often missing from current, valid match evidence in this
                  cohort. Use this to revisit job requirements or sourcing strategy, not to
                  auto-reject candidates.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {analytics.commonMissingRequirements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No repeated missing required skills are available for this window.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {analytics.commonMissingRequirements.map((item) => (
                      <div
                        key={item.skillId}
                        className="flex items-center justify-between rounded-md border px-3 py-2"
                      >
                        <Badge variant="secondary">{item.name}</Badge>
                        <span className="text-sm tabular-nums">
                          {item.applicationCount} applications
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Processing reliability</CardTitle>
              <CardDescription>
                Only recruiter-relevant failed operations are shown. Candidate CV text, identity,
                and failure payloads are intentionally excluded.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-hidden rounded-md border p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Operation</TableHead>
                    <TableHead className="text-right">Failures</TableHead>
                    <TableHead className="text-right">Latest failure</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {analytics.processingFailures.map((item) => (
                    <TableRow key={item.operation}>
                      <TableCell>
                        {item.operation === 'JOB_INTELLIGENCE'
                          ? 'Job intelligence'
                          : 'Candidate matching'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{item.failedCount}</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {formatDate(item.latestFailureAt, analytics.window.timezone)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs text-muted-foreground">
            <span>
              Window: {analytics.window.days} calendar days in {analytics.window.timezone}, through
              now. Aggregate-only; no candidate identity is returned.
            </span>
            <span>Generated {formatDate(analytics.generatedAt, analytics.window.timezone)}</span>
          </div>
        </>
      ) : null}
    </div>
  );
}
