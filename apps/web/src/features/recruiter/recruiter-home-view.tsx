'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  BriefcaseBusiness,
  CalendarClock,
  FileCheck2,
  Plus,
  UserCheck,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { MetricCard } from '@/components/page/metric-card';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import type { AdminCompanyItem, AdminOverview, AdminPage } from '@/features/admin/types';
import type {
  CompanyMembershipItem,
  RecruiterAnalyticsResponse,
  RecruiterProfile,
} from '@/features/recruiter/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import {
  ApiError,
  apiRequest,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];
const MAX_ANALYTICS_COMPANIES = 3;

type Stat = { label: string; value: number; icon: LucideIcon; hint?: string; href?: string };

function DistributionCard({
  title,
  entries,
  emptyLabel,
  formatNumber,
}: {
  title: string;
  entries: Array<{ key: string; label: string; count: number }>;
  emptyLabel: string;
  formatNumber: (value: number) => string;
}) {
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardAction>
          <span className="text-xs tabular-nums text-muted-foreground">{formatNumber(total)}</span>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyLabel}</p>
        ) : (
          <>
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={title}
            >
              {entries
                .filter((entry) => entry.count > 0)
                .map((entry, index) => (
                  <div
                    key={entry.key}
                    style={{
                      width: `${(entry.count / total) * 100}%`,
                      background: CHART_COLORS[index % CHART_COLORS.length],
                    }}
                  />
                ))}
            </div>
            <ul className="grid gap-2">
              {entries.map((entry, index) => (
                <li key={entry.key} className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: CHART_COLORS[index % CHART_COLORS.length] }}
                    />
                    <span className="truncate">{entry.label}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatNumber(entry.count)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function RecruiterHomeView() {
  const t = useTranslations('recruiter');
  const adminT = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [profile, setProfile] = useState<RecruiterProfile | null>(null);
  const [memberships, setMemberships] = useState<CompanyMembershipItem[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [unassigned, setUnassigned] = useState<number | null>(null);
  const [recent, setRecent] = useState<AdminCompanyItem[]>([]);
  const [analytics, setAnalytics] = useState<RecruiterAnalyticsResponse[]>([]);
  const [statsFailed, setStatsFailed] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadAdmin() {
      const [overviewResult, unassignedResult, recentResult] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview'),
        apiRequest<AdminPage<AdminCompanyItem>>(
          '/api/admin/companies?page=1&limit=1&ownership=UNASSIGNED',
        ),
        apiRequest<AdminPage<AdminCompanyItem>>('/api/admin/companies?page=1&limit=5'),
      ]);
      if (cancelled) return;
      setOverview(overviewResult);
      setUnassigned(unassignedResult.pagination.total);
      setRecent(recentResult.items);
    }
    async function loadMember() {
      const result = await apiRequest<CompanyMembershipItem[]>('/api/companies/me');
      if (cancelled) return;
      setMemberships(result);
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const active = result
        .filter((item) => item.status === 'ACTIVE')
        .slice(0, MAX_ANALYTICS_COMPANIES);
      const stats = await Promise.allSettled(
        active.map((item) =>
          apiRequest<RecruiterAnalyticsResponse>(
            `/api/companies/${item.company.id}/analytics?${new URLSearchParams({ days: '30', timezone })}`,
          ),
        ),
      );
      if (cancelled) return;
      setAnalytics(stats.flatMap((entry) => (entry.status === 'fulfilled' ? [entry.value] : [])));
      setStatsFailed(stats.some((entry) => entry.status === 'rejected'));
    }
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          return;
        }
        const adminAccess = hasWorkspaceAccess(session, 'admin');
        setIsAdmin(adminAccess);
        const [profileResult, dataResult] = await Promise.allSettled([
          apiRequest<RecruiterProfile>('/api/recruiters/me').catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
          adminAccess ? loadAdmin() : loadMember(),
        ]);
        if (cancelled) return;
        if (profileResult.status === 'fulfilled') {
          setProfile(profileResult.value);
        } else {
          setProfileError(getUserFacingError(profileResult.reason, t('profileLoadError')));
        }
        if (dataResult.status === 'rejected') {
          setError(getUserFacingError(dataResult.reason, t('companiesLoadError')));
        }
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('homeLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router, t]);

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-96 max-w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-28" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );

  const sumSummary = (pick: (item: RecruiterAnalyticsResponse['summary']) => number) =>
    analytics.reduce((sum, item) => sum + pick(item.summary), 0);
  const funnel = analytics[0];
  const funnelStages = funnel
    ? funnel.stages.filter((stage) => stage.reachedCount > 0 || stage.currentCount > 0)
    : [];
  const funnelMax = Math.max(1, ...funnelStages.map((stage) => stage.reachedCount));

  const adminStats: Stat[] = overview
    ? [
        {
          label: t('dashCompanies'),
          value: Object.values(overview.companies).reduce((sum, count) => sum + count, 0),
          icon: Building2,
          href: '/recruiter/companies',
          hint: t('dashCompanyTotal', { count: format.number(overview.companies.ACTIVE ?? 0) }),
        },
        {
          label: t('dashJobsPublished'),
          value: overview.jobs.PUBLISHED ?? 0,
          icon: BriefcaseBusiness,
        },
        {
          label: t('dashApplicationsTotal'),
          value: overview.applications,
          icon: FileCheck2,
          href: '/recruiter/applications',
        },
        {
          label: t('dashUnassigned'),
          value: unassigned ?? 0,
          icon: UserCheck,
          hint: (unassigned ?? 0) > 0 ? t('dashAssignOwner') : undefined,
          href: '/recruiter/companies',
        },
        { label: t('dashFailedAi'), value: overview.failedAiRuns.total, icon: Activity },
      ]
    : [];
  const memberStats: Stat[] = [
    { label: t('dashActiveJobs'), value: sumSummary((s) => s.activeJobs), icon: BriefcaseBusiness },
    { label: t('dashExpiring'), value: sumSummary((s) => s.expiringSoonJobs), icon: CalendarClock },
    {
      label: t('dashApplications30'),
      value: sumSummary((s) => s.applicationsReceived),
      icon: FileCheck2,
    },
    { label: t('dashHires30'), value: sumSummary((s) => s.hiresCompleted), icon: UserCheck },
  ];
  const stats = isAdmin ? adminStats : memberStats;

  const recentColumns: AppDataGridColumn<AdminCompanyItem>[] = [
    {
      id: 'name',
      header: adminT('tableCompany'),
      size: 320,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col whitespace-normal py-1">
          <span className="truncate text-sm font-medium">{row.original.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {format.date(row.original.createdAt)} · {row.original.slug}
          </span>
        </div>
      ),
    },
    {
      id: 'status',
      header: adminT('tableStatus'),
      size: 200,
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-2 py-1">
          {!row.original.hasOwner ? (
            <Badge variant="outline">{t('ownerUnassignedLabel')}</Badge>
          ) : null}
          <StatusBadge
            status={row.original.status}
            label={labels.companyStatus(row.original.status)}
          />
        </div>
      ),
    },
  ];

  const membershipActions = (companyId: string) => [
    {
      key: 'jobs',
      label: t('dashOpenJobs'),
      href: `/recruiter/companies/${companyId}/jobs`,
      icon: BriefcaseBusiness,
    },
    {
      key: 'applications',
      label: t('dashApplicants'),
      href: `/recruiter/companies/${companyId}/applications`,
      icon: Users,
    },
    {
      key: 'analytics',
      label: t('dashAnalytics'),
      href: `/recruiter/companies/${companyId}/analytics`,
      icon: BarChart3,
    },
  ];
  const membershipColumns: AppDataGridColumn<CompanyMembershipItem>[] = [
    {
      id: 'company',
      header: adminT('tableCompany'),
      size: 260,
      cell: ({ row }) => (
        <Link
          href={`/recruiter/companies/${row.original.company.id}`}
          className="flex min-w-0 flex-col whitespace-normal py-1 hover:underline"
        >
          <span className="truncate text-sm font-medium">{row.original.company.name}</span>
          <span className="text-xs text-muted-foreground">
            {labels.membershipRole(row.original.role)}
          </span>
        </Link>
      ),
    },
    {
      id: 'actions',
      header: '',
      size: 140,
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1">
          {membershipActions(row.original.company.id).map((action) => (
            <Button
              key={action.key}
              nativeButton={false}
              size="icon-sm"
              variant="ghost"
              aria-label={action.label}
              title={action.label}
              render={<Link href={action.href} />}
            >
              <action.icon />
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={
          profile
            ? t('homeWelcome', { name: profile.fullName })
            : isAdmin
              ? t('companyCatalogue')
              : t('homeSetupTitle')
        }
        description={isAdmin ? t('allCompaniesDescription') : t('homeDescription')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button nativeButton={false} render={<Link href="/recruiter/applications" />}>
              <Users />
              {t('applicationsInbox')}
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href="/recruiter/companies" />}
            >
              <Building2 />
              {isAdmin ? t('viewCompanyCatalogue') : t('companies')}
            </Button>
          </div>
        }
      />
      {error ? <PageEmptyState title={t('loadWorkspaceError')} description={error} /> : null}
      {!profile && !profileError && !error && !isAdmin ? (
        <Alert>
          <UserRound />
          <AlertTitle>{t('profileRequiredTitle')}</AlertTitle>
          <AlertDescription>
            {t('profileRequiredDescription')}{' '}
            <Link href="/recruiter/profile" className="underline underline-offset-4">
              {t('createProfile')}
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}
      {profileError ? (
        <PageEmptyState title={t('profileLoadError')} description={profileError} />
      ) : null}
      {!profile && !profileError && isAdmin ? (
        <Alert>
          <UserRound />
          <AlertTitle>{t('profile')}</AlertTitle>
          <AlertDescription>
            <Link href="/recruiter/profile" className="underline underline-offset-4">
              {t('createProfile')}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      {!error && (isAdmin || memberships.length > 0) ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat) => (
            <MetricCard
              key={stat.label}
              label={stat.label}
              value={format.number(stat.value)}
              hint={stat.hint}
              icon={stat.icon}
              href={stat.href}
            />
          ))}
        </div>
      ) : null}
      {!error && !isAdmin && statsFailed ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="size-3.5" />
          {t('dashStatsError')}
        </p>
      ) : null}

      {!error && isAdmin && overview ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DistributionCard
              title={t('dashCompaniesByStatus')}
              entries={Object.entries(overview.companies).map(([key, count]) => ({
                key,
                label: labels.companyStatus(key),
                count,
              }))}
              emptyLabel={t('dashNoData')}
              formatNumber={format.number}
            />
            <DistributionCard
              title={t('dashJobsByStatus')}
              entries={Object.entries(overview.jobs).map(([key, count]) => ({
                key,
                label: labels.jobStatus(key),
                count,
              }))}
              emptyLabel={t('dashNoData')}
              formatNumber={format.number}
            />
          </div>
          <Frame>
            <FrameHeader className="flex items-center justify-between gap-3">
              <FrameTitle>{t('dashRecentCompanies')}</FrameTitle>
              <Button
                nativeButton={false}
                size="sm"
                variant="ghost"
                render={<Link href="/recruiter/companies" />}
              >
                {t('dashViewAll')}
                <ArrowRight />
              </Button>
            </FrameHeader>
            <FramePanel className="p-0">
              <AppDataGrid
                columns={recentColumns}
                data={recent}
                getRowId={(row) => row.id}
                loading={false}
                minWidth={520}
                onRowClick={(company) => router.push(`/recruiter/companies/${company.id}`)}
                empty={<PageEmptyState title={t('dashNoData')} />}
              />
            </FramePanel>
          </Frame>
        </>
      ) : null}

      {!error && !isAdmin ? (
        memberships.length === 0 ? (
          <Card>
            <CardContent>
              <PageEmptyState
                title={t('createFirstCompany')}
                description={t('companyRequiredDescription')}
                icon={<Building2 />}
              >
                <Button nativeButton={false} render={<Link href="/recruiter/companies/new" />}>
                  <Plus />
                  {t('createCompany')}
                </Button>
              </PageEmptyState>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <Card>
              <CardHeader>
                <CardTitle>{t('dashFunnelTitle')}</CardTitle>
                {funnel ? (
                  <CardDescription>
                    {t('dashFunnelDescription', { company: funnel.company.name })}
                  </CardDescription>
                ) : null}
              </CardHeader>
              <CardContent>
                {funnelStages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('dashFunnelEmpty')}</p>
                ) : (
                  <ul className="grid gap-3">
                    {funnelStages.map((stage) => (
                      <li key={stage.id} className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="truncate">{stage.name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {format.number(stage.reachedCount)}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${(stage.reachedCount / funnelMax) * 100}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Frame>
              <FrameHeader className="flex items-center justify-between gap-3">
                <FrameTitle>{t('dashCompaniesTitle')}</FrameTitle>
                <Button
                  nativeButton={false}
                  size="sm"
                  variant="ghost"
                  render={<Link href="/recruiter/companies/new" />}
                >
                  <Plus />
                  {t('createCompany')}
                </Button>
              </FrameHeader>
              <FramePanel className="p-0">
                <AppDataGrid
                  columns={membershipColumns}
                  data={memberships}
                  getRowId={(row) => row.id}
                  loading={false}
                  minWidth={420}
                  empty={<PageEmptyState title={t('dashNoData')} />}
                />
              </FramePanel>
            </Frame>
          </div>
        )
      ) : null}
    </div>
  );
}
