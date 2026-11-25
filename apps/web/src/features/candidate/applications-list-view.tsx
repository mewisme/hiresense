'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { TableFilters } from '@/components/reui/table-filters';
import { Button } from '@hiresense/ui/components/button';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import type { CandidateApplicationListItem, CandidateApplicationsResponse } from '@hiresense/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

function applicationsPath(page: number, stage: string): string {
  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (stage !== 'ALL') params.set('stageCodes', stage);
  return `/api/candidates/me/applications?${params}`;
}

export function ApplicationsListView() {
  const t = useTranslations('candidate');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [items, setItems] = useState<CandidateApplicationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<CandidateApplicationsResponse['pagination'] | null>(
    null,
  );

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!session || !hasWorkspaceAccess(session, 'candidate')) {
          router.replace('/login');
          return;
        }
        const next = await apiRequest<CandidateApplicationsResponse>(applicationsPath(page, stage));
        if (!cancelled) {
          setItems(next.items);
          setPagination(next.pagination);
        }
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('appsLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router, stage, page, reloadKey]);

  // Application, matching or interview changes: silent snapshot of the current page/stage.
  // No loading flag, so the table stays rendered; filters and page are untouched.
  useRealtimeInvalidation({
    key: `candidate-applications:${stage}:${page}`,
    topics: ['me'],
    resources: ['applications', 'matching', 'interviews'],
    mode: 'collection',
    enabled: !loading && !error,
    refresh: async (signal) => {
      const next = await apiRequest<CandidateApplicationsResponse>(applicationsPath(page, stage), {
        signal,
      });
      if (signal.aborted) return;
      setItems(next.items);
      setPagination(next.pagination);
    },
  });

  const columns: AppDataGridColumn<CandidateApplicationListItem>[] = [
    {
      id: 'role',
      header: t('appsColRole'),
      size: 320,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <span className="font-medium">{row.original.jobVersion.title}</span>
          <span className="text-xs text-muted-foreground">{row.original.job.company.name}</span>
        </div>
      ),
    },
    {
      id: 'appliedAt',
      header: t('appsAppliedLabel'),
      size: 160,
      cell: ({ row }) => (
        <span className="text-sm tabular-nums">{format.date(row.original.appliedAt)}</span>
      ),
    },
    {
      id: 'stage',
      header: t('appsColStage'),
      size: 160,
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
      id: 'action',
      header: () => <span className="sr-only">{t('appsColAction')}</span>,
      size: 120,
      cell: ({ row }) => (
        <Button
          nativeButton={false}
          size="sm"
          variant="ghost"
          render={<Link href={`/candidate/applications/${row.original.id}`} />}
        >
          {t('appsView')}
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif
        title={t('appsTitle')}
        description={t('appsDescription')}
        action={
          <Button nativeButton={false} render={<Link href="/jobs" />}>
            {t('browseJobs')}
          </Button>
        }
      />
      <Frame>
        <FrameHeader>
          <TableFilters
            fields={[
              {
                id: 'stage',
                label: t('appsColStage'),
                type: 'select',
                options: [
                  'APPLIED',
                  'SCREENING',
                  'SHORTLISTED',
                  'INTERVIEW',
                  'OFFER',
                  'HIRED',
                  'REJECTED',
                  'WITHDRAWN',
                ].map((value) => ({ value, label: labels.recruitmentStage(value) })),
              },
            ]}
            values={{ stage: stage === 'ALL' ? '' : stage }}
            onChange={(values) => {
              setStage(values.stage || 'ALL');
              setPage(1);
            }}
          />
        </FrameHeader>
        <FramePanel className="p-0">
          <AppDataGrid
            columns={columns}
            data={items}
            getRowId={(row) => row.id}
            loading={loading}
            error={error}
            onRetry={() => setReloadKey((key) => key + 1)}
            minWidth={640}
            onRowClick={(row) => router.push(`/candidate/applications/${row.id}`)}
            pagination={{
              page,
              pageSize: 20,
              pageSizes: [20],
              total: pagination?.total ?? 0,
              onPageChange: setPage,
            }}
            empty={
              <PageEmptyState
                title={t('appsEmptyTitle')}
                description={t('appsEmptyDescription')}
                icon={<FileCheck2 />}
              >
                <Button nativeButton={false} render={<Link href="/jobs" />}>
                  {t('browseJobs')}
                </Button>
              </PageEmptyState>
            }
          />
        </FramePanel>
      </Frame>
    </div>
  );
}
