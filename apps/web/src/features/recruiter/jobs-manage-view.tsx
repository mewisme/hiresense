'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Plus } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { TableFilters } from '@/components/reui/table-filters';
import { RowActionsMenu } from '@/features/admin/row-actions-menu';
import type { ManagedJobListItem } from '@/features/recruiter/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

const JOB_STATUSES = ['PUBLISHED', 'DRAFT', 'PAUSED', 'CLOSED'];

export function JobsManageView({ companyId }: { companyId: string }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [jobs, setJobs] = useState<ManagedJobListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [status, setStatus] = useState('ALL');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          return;
        }
        const next = await apiRequest<ManagedJobListItem[]>(`/api/companies/${companyId}/jobs`);
        if (!cancelled) {
          setJobs(next);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('jobsLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, router, t, reload]);

  const jobTitle = (job: ManagedJobListItem) =>
    job.currentPublishedVersion?.title ?? job.currentDraftVersion?.title ?? job.slug;
  const term = query.toLowerCase();
  const rows = jobs.filter(
    (job) =>
      (status === 'ALL' || job.status === status) &&
      (!term || jobTitle(job).toLowerCase().includes(term)),
  );
  const createJobHref = `/recruiter/companies/${companyId}/jobs/new`;

  const columns: AppDataGridColumn<ManagedJobListItem>[] = [
    {
      id: 'job',
      header: t('job'),
      size: 360,
      cell: ({ row }) => (
        <span className="whitespace-normal py-1 font-medium text-foreground">
          {jobTitle(row.original)}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('status'),
      size: 150,
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} label={labels.jobStatus(row.original.status)} />
      ),
    },
    {
      id: 'draft',
      header: t('draft'),
      size: 120,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {row.original.currentDraftVersion
            ? t('versionPrefix', {
                version: format.number(row.original.currentDraftVersion.versionNo),
              })
            : t('dash')}
        </span>
      ),
    },
    {
      id: 'published',
      header: t('published'),
      size: 120,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {row.original.currentPublishedVersion
            ? t('versionPrefix', {
                version: format.number(row.original.currentPublishedVersion.versionNo),
              })
            : t('dash')}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      size: 64,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <RowActionsMenu
            actions={[
              {
                key: 'manage',
                label: t('manage'),
                onSelect: () =>
                  router.push(`/recruiter/companies/${companyId}/jobs/${row.original.id}`),
              },
            ]}
          />
        </div>
      ),
    },
  ];

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-72 max-w-full" />
        <Skeleton className="h-72" />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('jobsTitle')}
        description={t('jobsDescription')}
        action={
          <Button nativeButton={false} render={<Link href={createJobHref} />}>
            <Plus />
            {t('createJob')}
          </Button>
        }
      />
      <Frame>
        {!error && jobs.length > 0 ? (
          <FrameHeader>
            <TableFilters
              fields={[
                {
                  id: 'status',
                  label: t('status'),
                  type: 'select',
                  options: JOB_STATUSES.map((value) => ({ value, label: labels.jobStatus(value) })),
                },
                { id: 'query', label: t('job'), type: 'text' },
              ]}
              values={{ status: status === 'ALL' ? '' : status, query }}
              onChange={(values) => {
                setStatus(values.status || 'ALL');
                setQuery(values.query ?? '');
              }}
            />
          </FrameHeader>
        ) : null}
        <FramePanel className="p-0">
          <AppDataGrid
            columns={columns}
            data={rows}
            getRowId={(row) => row.id}
            loading={false}
            error={error}
            onRetry={() => {
              setLoading(true);
              setReload((current) => current + 1);
            }}
            minWidth={680}
            empty={
              jobs.length === 0 ? (
                <PageEmptyState
                  title={t('noJobsTitle')}
                  description={t('noJobsDescription')}
                  icon={<BriefcaseBusiness />}
                >
                  <Button nativeButton={false} render={<Link href={createJobHref} />}>
                    {t('createJob')}
                  </Button>
                </PageEmptyState>
              ) : (
                <PageEmptyState title={t('noJobsTitle')} icon={<BriefcaseBusiness />} />
              )
            }
          />
        </FramePanel>
      </Frame>
    </div>
  );
}
