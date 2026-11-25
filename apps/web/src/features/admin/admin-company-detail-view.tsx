'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Users } from 'lucide-react';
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
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';
import { Textarea } from '@hiresense/ui/components/textarea';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/page/page-header';
import { RecordLayout } from '@/components/page/record-layout';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import type { AdminCompanyDetail, AdminJobItem, AdminPage } from '@/features/admin/types';
import { CompanyOwnerAction } from './company-owner-action';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

type CompanyMembership = AdminCompanyDetail['memberships'][number];

export function AdminCompanyDetailView({ companyId }: { companyId: string }) {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [loaded, setLoaded] = useState<{
    companyId: string;
    company: AdminCompanyDetail;
  } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const requestKey = `${companyId}:${refreshKey}`;
  const company = loaded?.companyId === companyId ? loaded.company : null;
  const error = failure?.key === requestKey ? failure.message : null;

  useEffect(() => {
    let cancelled = false;
    apiRequest<AdminCompanyDetail>(`/api/admin/companies/${companyId}`)
      .then((result) => {
        if (!cancelled) setLoaded({ companyId, company: result });
      })
      .catch((loadError) => {
        if (!cancelled)
          setFailure({
            key: requestKey,
            message: getUserFacingError(loadError, t('loadCompanyError')),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, requestKey, t]);

  const memberColumns: AppDataGridColumn<CompanyMembership>[] = [
    {
      id: 'user',
      header: t('tableUser'),
      size: 280,
      cell: ({ row }) => (
        <span className="font-medium whitespace-normal break-all">{row.original.user.email}</span>
      ),
    },
    {
      id: 'role',
      header: t('tableRole'),
      size: 150,
      cell: ({ row }) => (
        <Badge variant="outline">{labels.membershipRole(row.original.role)}</Badge>
      ),
    },
    {
      id: 'membership',
      header: t('tableMembership'),
      size: 150,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          label={labels.membershipStatus(row.original.status)}
        />
      ),
    },
    {
      id: 'account',
      header: t('tableAccount'),
      size: 160,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.user.status}
          label={labels.userStatus(row.original.user.status)}
        />
      ),
    },
    {
      id: 'lastLogin',
      header: t('tableLastLogin'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {row.original.user.lastLoginAt ? format.date(row.original.user.lastLoginAt) : t('never')}
        </span>
      ),
    },
  ];

  if (!company && !error)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-96 max-w-full" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Skeleton className="h-72" />
          <Skeleton className="h-48" />
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={company?.name ?? t('companyFallback')}
        description={t('companyDetailDescription')}
        action={
          <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            {company && !company.deletedAt ? (
              <>
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<Link href={`/recruiter/companies/${company.id}`} />}
                >
                  {t('openBusinessWorkspace')}
                </Button>
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<Link href={`/recruiter/companies/${company.id}/jobs`} />}
                >
                  {t('openCompanyJobs')}
                </Button>
                <CompanyStatusAction
                  company={company}
                  onChanged={() => setRefreshKey((value) => value + 1)}
                />
              </>
            ) : null}
            <Button
              nativeButton={false}
              variant="outline"
              render={<Link href="/admin/companies" />}
            >
              {t('backToCompanies')}
            </Button>
          </div>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => setRefreshKey((value) => value + 1)}>
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {company ? (
        <RecordLayout
          main={
            <Tabs defaultValue="overview">
              <TabsList>
                <TabsTrigger value="overview">{t('tabOverview')}</TabsTrigger>
                <TabsTrigger value="members">{t('tabMembers')}</TabsTrigger>
                <TabsTrigger value="jobs">{t('tabJobs')}</TabsTrigger>
              </TabsList>
              <TabsContent value="overview">
                <Card>
                  <CardContent>
                    <CompanyOwnerAction
                      company={company}
                      onChanged={() => setRefreshKey((value) => value + 1)}
                    />
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="members">
                <AdminTableFrame>
                  <AppDataGrid
                    columns={memberColumns}
                    data={company.memberships}
                    getRowId={(row) => row.id}
                    loading={false}
                    minWidth={820}
                    empty={
                      <AdminEmpty
                        icon={<Users />}
                        title={t('noMembers')}
                        description={t('noMembersDescription')}
                      />
                    }
                  />
                </AdminTableFrame>
              </TabsContent>
              <TabsContent value="jobs">
                <CompanyJobsTable companyId={company.id} />
              </TabsContent>
            </Tabs>
          }
          aside={
            <Card>
              <CardHeader>
                <CardTitle>{company.name}</CardTitle>
                <CardDescription>{company.slug}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge status={company.status} label={labels.companyStatus(company.status)} />
                {company.deletedAt ? (
                  <Badge variant="destructive-light">{t('deletedCompany')}</Badge>
                ) : null}
                <span className="text-muted-foreground">
                  {t('createdAt', { date: format.date(company.createdAt) })}
                </span>
              </CardContent>
            </Card>
          }
        />
      ) : null}
    </div>
  );
}

function CompanyJobsTable({ companyId }: { companyId: string }) {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminJobItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(pageSize),
          companyId,
        });
        const result = await apiRequest<AdminPage<AdminJobItem>>(`/api/admin/jobs?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('loadJobsError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, page, pageSize, refreshKey, t]);

  const columns: AppDataGridColumn<AdminJobItem>[] = [
    {
      id: 'role',
      header: t('tableRole'),
      size: 300,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <span className="font-medium">
            {row.original.currentPublishedVersion?.title ?? row.original.slug}
          </span>
          <span className="text-xs text-muted-foreground">{row.original.slug}</span>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('tableStatus'),
      size: 150,
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} label={labels.jobStatus(row.original.status)} />
      ),
    },
    {
      id: 'applications',
      header: t('tableApplications'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.number(row.original.applicationCount)}</span>
      ),
    },
    {
      id: 'created',
      header: t('tableCreated'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <AdminTableFrame>
      <AppDataGrid
        columns={columns}
        data={items}
        getRowId={(row) => row.id}
        loading={loading}
        error={error}
        onRetry={() => setRefreshKey((value) => value + 1)}
        minWidth={720}
        pagination={{
          page,
          pageSize,
          total,
          onPageChange: setPage,
          onPageSizeChange: (size) => {
            setPageSize(size);
            setPage(1);
          },
        }}
        empty={
          <AdminEmpty
            icon={<BriefcaseBusiness />}
            title={t('noJobsFound')}
            description={t('noJobsDescription')}
          />
        }
      />
    </AdminTableFrame>
  );
}

function CompanyStatusAction({
  company,
  onChanged,
}: {
  company: AdminCompanyDetail;
  onChanged: () => void;
}) {
  const t = useTranslations('admin');
  const canSuspend = company.status === 'ACTIVE';
  const canReactivate = company.status === 'SUSPENDED';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (company.deletedAt || (!canSuspend && !canReactivate)) return null;
  const reactivating = canReactivate;
  const label = reactivating ? t('reactivate') : t('suspend');

  async function submit() {
    const trimmedReason = reason.trim();
    if (company.deletedAt || trimmedReason.length < 3) return;
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/companies/${company.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: reactivating ? 'ACTIVE' : 'SUSPENDED',
          confirmation: reactivating ? 'REACTIVATE' : 'SUSPEND',
          reason: trimmedReason,
        }),
      });
      setOpen(false);
      setReason('');
      onChanged();
    } catch (submitError) {
      setError(
        getUserFacingError(
          submitError,
          reactivating ? t('reactivateCompanyError') : t('suspendCompanyError'),
        ),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setReason('');
          setError(null);
        }
      }}
    >
      <AlertDialogTrigger
        render={<Button variant={reactivating ? 'outline' : 'destructive'} size="sm" />}
      >
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('companyActionTitle', { label, name: company.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {reactivating ? t('reactivateCompanyDescription') : t('suspendCompanyDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t('reasonPlaceholder')}
          maxLength={500}
          disabled={pending}
          aria-label={t('companyActionReasonLabel', { label })}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant={reactivating ? 'default' : 'destructive'}
            disabled={pending || reason.trim().length < 3}
            onClick={() => void submit()}
          >
            {pending
              ? t('pendingLabelEllipsis', { label })
              : reactivating
                ? t('confirmReactivate')
                : t('confirmSuspend')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
