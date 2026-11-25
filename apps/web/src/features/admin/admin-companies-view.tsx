'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/reui/badge';
import { TableFilters } from '@/components/reui/table-filters';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import type { AdminCompanyItem, AdminPage } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

const STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;

export function AdminCompaniesView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminCompanyItem[]>([]);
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
        const result = await apiRequest<AdminPage<AdminCompanyItem>>(
          `/api/admin/companies?${params}`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('loadCompaniesError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, refreshKey, status, t]);

  const columns: AppDataGridColumn<AdminCompanyItem>[] = [
    {
      id: 'company',
      header: t('tableCompany'),
      size: 320,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <Link
            href={`/admin/companies/${row.original.id}`}
            className="font-medium hover:underline"
          >
            {row.original.name}
          </Link>
          <span className="text-xs text-muted-foreground">{row.original.slug}</span>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('tableStatus'),
      size: 220,
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge
            status={row.original.status}
            label={labels.companyStatus(row.original.status)}
          />
          {row.original.deletedAt ? (
            <Badge variant="destructive-light">{t('deletedCompany')}</Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'members',
      header: t('tableMembers'),
      size: 110,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.number(row.original.membershipCount)}</span>
      ),
    },
    {
      id: 'jobs',
      header: t('tableJobs'),
      size: 110,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.number(row.original.jobCount)}</span>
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
    <div className="flex flex-col gap-6">
      <PageHeader title={t('companiesTitle')} description={t('companiesDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'status',
                label: t('tableStatus'),
                type: 'select',
                options: STATUSES.map((value) => ({ value, label: labels.companyStatus(value) })),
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
          minWidth={820}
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
              icon={<Building2 />}
              title={t('noCompaniesFound')}
              description={t('noCompaniesDescription')}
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
