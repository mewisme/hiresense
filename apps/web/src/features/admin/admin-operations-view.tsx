'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, RefreshCw, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { NotificationOperationItem, NotificationOperationsResponse } from '@hiresense/types';
import { Button } from '@hiresense/ui/components/button';
import { Badge } from '@/components/reui/badge';
import { TableFilters } from '@/components/reui/table-filters';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { MetricCard } from '@/components/page/metric-card';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

const KINDS = ['PROCESSING', 'DELIVERY'] as const;

type Kind = (typeof KINDS)[number];

export function AdminOperationsView() {
  const t = useTranslations('admin.operations');
  const format = useAppFormatters();

  const [data, setData] = useState<NotificationOperationsResponse | null>(null);
  const [kind, setKind] = useState<Kind | ''>('');
  const [status, setStatus] = useState<string>('FAILED');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchOperations = useCallback(
    async (signal: AbortSignal) => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(pageSize),
        status,
      });
      if (kind) params.set('kind', kind);
      const result = await apiRequest<NotificationOperationsResponse>(
        `/api/admin/notifications/operations?${params}`,
        { signal },
      );
      if (!signal.aborted) setData(result);
    },
    [kind, page, pageSize, status],
  );

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        await fetchOperations(controller.signal);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(getUserFacingError(loadError, t('loadError')));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [fetchOperations, refreshKey, t]);

  // Operations/processing incidents reload the current kind/status/page silently.
  useRealtimeInvalidation({
    key: `admin-operations:${kind}:${status}:${page}:${pageSize}`,
    topics: ['admin:notification-operations'],
    resources: ['notification-operations'],
    mode: 'collection',
    refresh: fetchOperations,
  });

  const items = data?.items ?? [];
  const summary = data?.summary;
  const total = data?.pagination.total ?? 0;

  const columns: AppDataGridColumn<NotificationOperationItem>[] = [
    {
      id: 'task',
      header: t('colTask'),
      size: 240,
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Badge variant="outline">{row.original.kind}</Badge>
          <span className="text-xs font-medium">{row.original.sourceType}</span>
        </div>
      ),
    },
    {
      id: 'sourceId',
      header: t('colId'),
      size: 220,
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.sourceId}</span>
      ),
    },
    {
      id: 'company',
      header: t('colCompany'),
      size: 200,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">{row.original.company?.name ?? '–'}</span>
      ),
    },
    {
      id: 'code',
      header: t('colCode'),
      size: 200,
      cell: ({ row }) =>
        row.original.code ? (
          <Badge variant="destructive-light" className="font-mono">
            {row.original.code}
          </Badge>
        ) : (
          '–'
        ),
    },
    {
      id: 'attempts',
      header: t('colAttempts'),
      size: 100,
      cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}</span>,
    },
    {
      id: 'time',
      header: t('colTime'),
      size: 140,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('colStatus'),
      size: 140,
      cell: ({ row }) => <StatusBadge status={row.original.status} label={row.original.status} />,
    },
  ];

  const channelValue = (enabled: boolean | undefined) =>
    enabled === undefined ? '–' : enabled ? t('channelReady') : t('channelOff');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        action={
          <Button variant="outline" size="sm" onClick={() => setRefreshKey((v) => v + 1)}>
            <RefreshCw data-icon="inline-start" aria-hidden />
            {t('refresh')}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard
          label={t('processingFailures')}
          icon={AlertTriangle}
          value={summary ? format.number(summary.failedProcessing) : '–'}
        />
        <MetricCard
          label={t('deliveryFailures')}
          icon={Send}
          value={summary ? format.number(summary.failedDelivery) : '–'}
        />
        <MetricCard
          label={t('pendingDelivery')}
          icon={Clock}
          value={summary ? format.number(summary.pendingDelivery) : '–'}
          hint={
            summary?.oldestPendingAt
              ? t('pendingSince', { date: format.date(summary.oldestPendingAt) })
              : undefined
          }
        />
        <MetricCard
          label={t('webPush')}
          icon={Activity}
          value={channelValue(summary?.channels.push.enabled)}
          hint={summary?.channels.push.enabled ? undefined : summary?.channels.push.reason}
        />
        <MetricCard
          label={t('emailResend')}
          icon={Send}
          value={channelValue(summary?.channels.email.enabled)}
          hint={summary?.channels.email.enabled ? undefined : summary?.channels.email.reason}
        />
      </div>

      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'kind',
                label: t('filterKind'),
                type: 'select',
                options: [
                  { value: 'PROCESSING', label: t('kindProcessing') },
                  { value: 'DELIVERY', label: t('kindDelivery') },
                ],
              },
              {
                id: 'status',
                label: t('filterStatus'),
                type: 'select',
                options: [
                  { value: 'FAILED', label: t('statusFailed') },
                  { value: 'PENDING', label: t('statusPending') },
                  { value: 'SUCCEEDED', label: t('statusSucceeded') },
                ],
              },
            ]}
            values={{ kind, status }}
            onChange={(values) => {
              setKind(
                values.kind === 'PROCESSING' || values.kind === 'DELIVERY' ? values.kind : '',
              );
              setStatus(values.status || 'FAILED');
              setPage(1);
            }}
          />
        }
      >
        <AppDataGrid
          columns={columns}
          data={items}
          getRowId={(row) => `${row.kind}:${row.sourceType}:${row.sourceId}`}
          loading={loading}
          error={error}
          onRetry={() => setRefreshKey((v) => v + 1)}
          minWidth={1100}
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
              icon={<CheckCircle2 />}
              title={t('emptyTitle')}
              description={t('emptyDescription')}
            />
          }
        />
      </AdminTableFrame>
    </div>
  );
}
