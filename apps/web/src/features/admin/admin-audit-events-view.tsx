'use client';

import { useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { Input } from '@hiresense/ui/components/input';
import { useTranslations } from 'next-intl';
import { TableFilters } from '@/components/reui/table-filters';
import { FilterTextEditor } from '@/components/reui/filters/filters-editors';
import type { FilterEditorProps } from '@/components/reui/filters/filters-types';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { PageHeader } from '@/components/page/page-header';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import type { AdminAuditEventItem, AdminPage } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest } from '@/lib/api-client';

function AuditDateEditor({
  field,
  value,
  onValueChange,
  autoFocusProps,
  commit,
  cancel,
  labels,
}: FilterEditorProps) {
  const date = typeof value === 'string' ? value : '';
  return (
    <form
      className="flex min-w-0 flex-col gap-2 p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (date) commit(date);
      }}
    >
      <Input
        {...autoFocusProps}
        type="date"
        required
        value={date}
        aria-label={field.label}
        onChange={(event) => onValueChange(event.target.value)}
      />
      <div className="flex items-center justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>
          {labels.discard}
        </Button>
        <Button type="submit" size="sm" disabled={!date}>
          {labels.apply}
        </Button>
      </div>
    </form>
  );
}

const ACTIONS = [
  'ADMIN_USER_ENABLED',
  'ADMIN_USER_DISABLED',
  'ADMIN_COMPANY_SUSPENDED',
  'ADMIN_COMPANY_REACTIVATED',
  'ADMIN_JOB_SUSPENDED',
  'ADMIN_JOB_CLOSED',
  'ADMIN_JOB_REINSTATED',
  'ADMIN_RECRUITER_REQUEST_APPROVED',
  'ADMIN_RECRUITER_REQUEST_REJECTED',
] as const;

export function AdminAuditEventsView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const [items, setItems] = useState<AdminAuditEventItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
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
        if (action) params.set('action', action);
        if (entityType) params.set('entityType', entityType);
        if (actorId) params.set('actorId', actorId);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const result = await apiRequest<AdminPage<AdminAuditEventItem>>(
          `/api/admin/audit-events?${params}`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : t('loadAuditError'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, action, entityType, actorId, from, to, refreshKey, t]);

  const columns: AppDataGridColumn<AdminAuditEventItem>[] = [
    {
      id: 'action',
      header: t('tableAction'),
      size: 260,
      cell: ({ row }) => <Badge variant="outline">{row.original.action}</Badge>,
    },
    {
      id: 'actor',
      header: t('tableActor'),
      size: 220,
      cell: ({ row }) => (
        <span className="whitespace-normal break-all">
          {row.original.actor?.email ?? t('system')}
        </span>
      ),
    },
    {
      id: 'target',
      header: t('tableTarget'),
      size: 200,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 py-1">
          <span>{row.original.entityType ?? '-'}</span>
          {row.original.entityId ? (
            <span
              className="max-w-40 truncate font-mono text-xs text-muted-foreground"
              title={row.original.entityId}
            >
              {row.original.entityId}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'request',
      header: t('tableRequest'),
      size: 180,
      cell: ({ row }) =>
        row.original.requestId ? (
          <span
            className="block max-w-40 truncate font-mono text-xs"
            title={row.original.requestId}
          >
            {row.original.requestId}
          </span>
        ) : (
          '-'
        ),
    },
    {
      id: 'reason',
      header: t('tableReason'),
      size: 260,
      cell: ({ row }) => {
        const reason = auditReason(row.original);
        return (
          <span className="block max-w-64 truncate" title={reason ?? undefined}>
            {reason ?? '-'}
          </span>
        );
      },
    },
    {
      id: 'time',
      header: t('tableTime'),
      size: 180,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.dateTime(row.original.createdAt)}
        </span>
      ),
    },
  ];

  const hasFilters = Boolean(action || entityType || actorId || from || to);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('auditTitle')} description={t('auditDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'action',
                label: t('tableAction'),
                type: 'select',
                options: ACTIONS.map((value) => ({ value, label: value })),
              },
              {
                id: 'entityType',
                label: t('entityType'),
                type: 'select',
                editor: FilterTextEditor,
              },
              { id: 'actorId', label: t('actorIdLabel'), type: 'select', editor: FilterTextEditor },
              { id: 'from', label: t('fromDate'), type: 'select', editor: AuditDateEditor },
              { id: 'to', label: t('toDate'), type: 'select', editor: AuditDateEditor },
            ]}
            values={{ action, entityType, actorId, from, to }}
            onChange={(values) => {
              setAction(values.action ?? '');
              setEntityType((values.entityType ?? '').trim());
              setActorId((values.actorId ?? '').trim());
              setFrom(values.from ?? '');
              setTo(values.to ?? '');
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
              icon={<ScrollText />}
              title={t('noAuditEvents')}
              description={t('noAuditEventsDescription')}
              onClearFilters={
                hasFilters
                  ? () => {
                      setAction('');
                      setEntityType('');
                      setActorId('');
                      setFrom('');
                      setTo('');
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

function auditReason(item: AdminAuditEventItem) {
  const reason = item.metadata.reason;
  return typeof reason === 'string' ? reason : null;
}
