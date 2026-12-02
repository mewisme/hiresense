'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/reui/badge';
import { TableFilters } from '@/components/reui/table-filters';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import { AiRunRetryAction } from '@/features/admin/ai-run-retry-action';
import type { AdminAiRunItem, AdminPage } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

const TYPES = ['RESUME_PARSE', 'JOB_INTELLIGENCE', 'APPLICATION_MATCH'] as const;
const STATUSES = ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'] as const;

export function AdminAiRunsView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminAiRunItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchRuns = useCallback(
    async (signal: AbortSignal) => {
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      if (type) params.set('type', type);
      if (status) params.set('status', status);
      const result = await apiRequest<AdminPage<AdminAiRunItem>>(`/api/admin/ai-runs?${params}`, {
        signal,
      });
      if (signal.aborted) return;
      setItems(result.items);
      setTotal(result.pagination.total);
    },
    [page, pageSize, status, type],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; state is set when the request starts
    setLoading(true);
    setError(null);
    fetchRuns(controller.signal)
      .catch((loadError) => {
        if (!controller.signal.aborted)
          setError(loadError instanceof Error ? loadError.message : t('loadAiRunsError'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [fetchRuns, reloadKey, t]);

  // Run changes reload the current filter/page silently (no skeleton).
  useRealtimeInvalidation({
    key: `admin-ai-runs:${page}:${pageSize}:${type}:${status}`,
    topics: ['admin:ai-runs'],
    resources: ['ai-runs'],
    mode: 'collection',
    refresh: fetchRuns,
  });

  const columns: AppDataGridColumn<AdminAiRunItem>[] = [
    {
      id: 'run',
      header: t('tableRun'),
      size: 240,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 py-1">
          <span className="font-medium">{labels.aiRunType(row.original.type)}</span>
          <span
            className="max-w-56 truncate font-mono text-xs text-muted-foreground"
            title={row.original.targetId}
          >
            {row.original.targetId}
          </span>
        </div>
      ),
    },
    {
      id: 'pipeline',
      header: t('tablePipeline'),
      size: 200,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <span>{row.original.pipelineVersion.code}</span>
          <span className="text-xs text-muted-foreground">
            {t('pipelineVersion', { version: row.original.pipelineVersion.semanticVersion })}
          </span>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('tableStatus'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          label={labels.processingStatus(row.original.status)}
        />
      ),
    },
    {
      id: 'created',
      header: t('tableCreated'),
      size: 170,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.dateTime(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: 'error',
      header: t('tableError'),
      size: 260,
      cell: ({ row }) =>
        row.original.errorCode ? (
          <div className="flex max-w-64 flex-col gap-0.5 py-1">
            <span className="font-mono text-xs">{row.original.errorCode}</span>
            <span
              className="truncate text-xs text-muted-foreground"
              title={row.original.errorMessage ?? undefined}
            >
              {row.original.errorMessage ?? t('noErrorMessage')}
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      id: 'autoRetry',
      header: t('tableAutoRetry'),
      size: 220,
      cell: ({ row }) => {
        const recovery = row.original.recovery;
        if (!recovery) return <span className="text-muted-foreground">-</span>;
        return (
          <div className="flex flex-col gap-1 whitespace-normal py-1">
            <span className="text-xs">
              {t('aiRunAutoRetryAttempts', { count: recovery.attempts })}
            </span>
            {recovery.gaveUpAt ? (
              <Badge variant="destructive-light">
                {recovery.gaveUpReason === 'STALE_EXHAUSTED'
                  ? t('aiRunGaveUpStale')
                  : t('aiRunGaveUpMaxAttempts')}
              </Badge>
            ) : recovery.nextAttemptAt ? (
              <span className="text-xs text-muted-foreground">
                {t('aiRunAutoRetryNext', { time: format.dateTime(recovery.nextAttemptAt) })}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('tableActions')}</span>,
      size: 80,
      cell: ({ row }) => (
        <AiRunRetryAction item={row.original} onChanged={() => setReloadKey((key) => key + 1)} />
      ),
    },
  ];

  const hasFilters = Boolean(type || status);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('aiRunsTitle')} description={t('aiRunsDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'type',
                label: t('tableRun'),
                type: 'select',
                options: TYPES.map((value) => ({ value, label: labels.aiRunType(value) })),
              },
              {
                id: 'status',
                label: t('tableStatus'),
                type: 'select',
                options: STATUSES.map((value) => ({
                  value,
                  label: labels.processingStatus(value),
                })),
              },
            ]}
            values={{ type, status }}
            onChange={(values) => {
              setType(values.type ?? '');
              setStatus(values.status ?? '');
              setPage(1);
            }}
          />
        }
      >
        <AppDataGrid
          columns={columns}
          data={items}
          getRowId={(row) => `${row.type}:${row.id}`}
          loading={loading}
          error={error}
          onRetry={() => setReloadKey((key) => key + 1)}
          minWidth={1200}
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
              icon={<Activity />}
              title={t('noAiRunsFound')}
              description={t('noAiRunsDescription')}
              onClearFilters={
                hasFilters
                  ? () => {
                      setType('');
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
