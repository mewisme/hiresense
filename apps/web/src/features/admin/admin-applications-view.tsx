'use client';

import { useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TableFilters } from '@/components/reui/table-filters';
import { FilterTextEditor } from '@/components/reui/filters/filters-editors';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import type { AdminApplicationItem, AdminApplicationsResponse } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest } from '@/lib/api-client';

const STAGES = [
  'APPLIED',
  'SCREENING',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFER',
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export function AdminApplicationsView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminApplicationItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [stageCode, setStageCode] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [jobId, setJobId] = useState('');
  const [q, setQ] = useState('');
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
        if (stageCode) params.append('stageCodes', stageCode);
        if (companyId) params.append('companyIds', companyId);
        if (jobId) params.append('jobIds', jobId);
        if (q) params.set('q', q);
        const result = await apiRequest<AdminApplicationsResponse>(
          `/api/admin/applications?${params}`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : t('loadApplicationsError'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, stageCode, companyId, jobId, q, refreshKey, t]);

  const columns: AppDataGridColumn<AdminApplicationItem>[] = [
    {
      id: 'candidate',
      header: t('tableCandidate'),
      size: 260,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <span className="font-medium">{row.original.candidateProfile.fullName}</span>
          <span className="text-xs text-muted-foreground">
            {row.original.candidateProfile.user.email}
          </span>
        </div>
      ),
    },
    {
      id: 'role',
      header: t('tableRole'),
      size: 240,
      cell: ({ row }) => <span className="whitespace-normal">{row.original.jobVersion.title}</span>,
    },
    {
      id: 'company',
      header: t('tableCompany'),
      size: 200,
      cell: ({ row }) => <span className="whitespace-normal">{row.original.job.company.name}</span>,
    },
    {
      id: 'stage',
      header: t('tableStage'),
      size: 150,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.currentStage.code}
          label={labels.recruitmentStage(
            row.original.currentStage.code,
            row.original.currentStage.name,
          )}
        />
      ),
    },
    {
      id: 'aiRun',
      header: t('tableAiRun'),
      size: 190,
      cell: ({ row }) =>
        row.original.currentMatchRun ? (
          <div className="flex flex-col gap-1">
            <StatusBadge
              status={row.original.currentMatchRun.status}
              label={labels.processingStatus(row.original.currentMatchRun.status)}
            />
            <span className="text-xs text-muted-foreground">
              {row.original.currentMatchRun.pipelineVersion.code}
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">{t('notRun')}</span>
        ),
    },
    {
      id: 'applied',
      header: t('tableApplied'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.appliedAt)}
        </span>
      ),
    },
  ];

  const hasFilters = Boolean(stageCode || companyId || jobId || q);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('applicationsTitle')} description={t('applicationsDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'stageCode',
                label: t('tableStage'),
                type: 'select',
                options: STAGES.map((value) => ({ value, label: labels.recruitmentStage(value) })),
              },
              { id: 'q', label: t('searchLabel'), type: 'text' },
              {
                id: 'companyId',
                label: t('companyIdLabel'),
                type: 'select',
                editor: FilterTextEditor,
              },
              { id: 'jobId', label: t('jobIdLabel'), type: 'select', editor: FilterTextEditor },
            ]}
            values={{ stageCode, q, companyId, jobId }}
            onChange={(values) => {
              setStageCode(values.stageCode ?? '');
              setQ((values.q ?? '').trim());
              setCompanyId((values.companyId ?? '').trim());
              setJobId((values.jobId ?? '').trim());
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
          minWidth={1000}
          pagination={{
            page,
            pageSize,
            pageSizes: [20, 50],
            total,
            onPageChange: setPage,
            onPageSizeChange: (size) => {
              setPageSize(size);
              setPage(1);
            },
          }}
          empty={
            <AdminEmpty
              icon={<FileCheck2 />}
              title={t('noApplicationsFound')}
              description={t('noApplicationsDescription')}
              onClearFilters={
                hasFilters
                  ? () => {
                      setStageCode('');
                      setCompanyId('');
                      setJobId('');
                      setQ('');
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
