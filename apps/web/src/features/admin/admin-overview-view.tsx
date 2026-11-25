'use client';

import { useEffect, useState } from 'react';
import { Activity, Building2, BriefcaseBusiness, FileCheck2, Users } from 'lucide-react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { useTranslations } from 'next-intl';
import { MetricCard } from '@/components/page/metric-card';
import { PageHeader } from '@/components/page/page-header';
import type { AdminOverview } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest } from '@/lib/api-client';

export function AdminOverviewView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AdminOverview>('/api/admin/overview')
      .then((result) => {
        if (!cancelled) setOverview(result);
      })
      .catch((loadError) => {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : t('overviewLoadError'));
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, t]);

  const cards = overview
    ? [
        { label: t('cardActiveUsers'), value: overview.users.ACTIVE ?? 0, icon: Users },
        { label: t('cardActiveCompanies'), value: overview.companies.ACTIVE ?? 0, icon: Building2 },
        {
          label: t('cardPublishedJobs'),
          value: overview.jobs.PUBLISHED ?? 0,
          icon: BriefcaseBusiness,
        },
        { label: t('cardApplications'), value: overview.applications, icon: FileCheck2 },
        { label: t('activeAiPipelines'), value: overview.activePipelines, icon: Activity },
        { label: t('cardFailedAiRuns'), value: overview.failedAiRuns.total, icon: Activity },
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('overviewTitle')} description={t('overviewDescription')} />
      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null);
                setReloadKey((value) => value + 1);
              }}
            >
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {!overview && !error ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
      ) : null}
      {overview ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <MetricCard
              key={card.label}
              label={card.label}
              value={format.number(card.value)}
              icon={card.icon}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
