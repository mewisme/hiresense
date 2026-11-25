'use client';

import { useEffect, useState } from 'react';
import { BriefcaseBusiness } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@hiresense/ui/components/alert-dialog';
import { Textarea } from '@hiresense/ui/components/textarea';
import { TableFilters } from '@/components/reui/table-filters';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import { RowActionsMenu, type RowAction } from '@/features/admin/row-actions-menu';
import type { AdminJobItem, AdminPage } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest } from '@/lib/api-client';

const STATUSES = ['DRAFT', 'PUBLISHED', 'PAUSED', 'CLOSED', 'ARCHIVED', 'SUSPENDED'] as const;

export function AdminJobsView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminJobItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
        if (status) params.set('status', status);
        const result = await apiRequest<AdminPage<AdminJobItem>>(`/api/admin/jobs?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : t('loadJobsError'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, status, refreshKey, t]);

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
      id: 'company',
      header: t('tableCompany'),
      size: 220,
      cell: ({ row }) => <span className="whitespace-normal">{row.original.company.name}</span>,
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
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('tableAction')}</span>,
      size: 80,
      cell: ({ row }) => (
        <JobStatusAction
          item={row.original}
          onChanged={() => setRefreshKey((value) => value + 1)}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('jobsTitle')} description={t('jobsDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'status',
                label: t('tableStatus'),
                type: 'select',
                options: STATUSES.map((value) => ({ value, label: labels.jobStatus(value) })),
              },
            ]}
            values={{ status }}
            onChange={(values) => {
              setStatus(values.status ?? '');
              setPage(1);
            }}
          />
        }
      >
        <AppDataGrid
          columns={columns}
          data={items}
          getRowId={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={() => setRefreshKey((value) => value + 1)}
          minWidth={900}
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
              onClearFilters={
                status
                  ? () => {
                      setStatus('');
                      setPage(1);
                    }
                  : undefined
              }
            />
          }
        />
      </AdminTableFrame>
    </div>
  );
}

function JobStatusAction({ item, onChanged }: { item: AdminJobItem; onChanged: () => void }) {
  const t = useTranslations('admin');
  const [openAction, setOpenAction] = useState<'SUSPEND' | 'CLOSE' | 'REINSTATE' | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (item.status === 'ARCHIVED') {
    return <span className="text-xs text-muted-foreground">{t('archived')}</span>;
  }

  const actionLabel =
    openAction === 'SUSPEND'
      ? t('suspend')
      : openAction === 'CLOSE'
        ? t('close')
        : openAction === 'REINSTATE'
          ? t('reinstate')
          : '';

  async function submit(action: 'SUSPEND' | 'CLOSE' | 'REINSTATE') {
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/jobs/${item.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          action,
          reason: reason.trim() || undefined,
        }),
      });
      setOpenAction(null);
      setReason('');
      onChanged();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('updateJobStatusError'));
    } finally {
      setPending(false);
    }
  }

  const actions: RowAction[] =
    item.status !== 'SUSPENDED' && item.status !== 'CLOSED'
      ? [
          {
            key: 'suspend',
            label: t('suspend'),
            destructive: true,
            onSelect: () => setOpenAction('SUSPEND'),
          },
          { key: 'close', label: t('close'), onSelect: () => setOpenAction('CLOSE') },
        ]
      : [{ key: 'reinstate', label: t('reinstate'), onSelect: () => setOpenAction('REINSTATE') }];

  return (
    <>
      <RowActionsMenu actions={actions} />
      <AlertDialog
        open={openAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setOpenAction(null);
            setReason('');
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {openAction !== null
                ? t('jobActionTitle', { label: actionLabel, slug: item.slug })
                : null}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {openAction === 'SUSPEND' && t('suspendJobDescription')}
              {openAction === 'CLOSE' && t('closeJobDescription')}
              {openAction === 'REINSTATE' && t('reinstateJobDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('moderationReasonPlaceholder')}
            maxLength={500}
            disabled={pending}
            aria-label={t('moderationReasonLabel')}
          />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant={openAction === 'SUSPEND' ? 'destructive' : 'default'}
              disabled={pending}
              onClick={() => {
                if (openAction) void submit(openAction);
              }}
            >
              {pending
                ? t('updating')
                : openAction === 'SUSPEND'
                  ? t('confirmSuspendJob')
                  : openAction === 'CLOSE'
                    ? t('confirmCloseJob')
                    : t('confirmReinstateJob')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
