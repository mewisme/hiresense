'use client';

import { useEffect, useState } from 'react';
import { Activity, Building2, BriefcaseBusiness, FileCheck2, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageHeader } from '@/components/page/page-header';
import type { AdminOverview } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

export function AdminOverviewView() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AdminOverview>('/api/admin/overview')
      .then((result) => {
        if (!cancelled) setOverview(result);
      })
      .catch((loadError) => {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load admin overview.',
          );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const cards = overview
    ? [
        { label: 'Active users', value: overview.users.ACTIVE ?? 0, icon: Users },
        { label: 'Active companies', value: overview.companies.ACTIVE ?? 0, icon: Building2 },
        { label: 'Published jobs', value: overview.jobs.PUBLISHED ?? 0, icon: BriefcaseBusiness },
        { label: 'Applications', value: overview.applications, icon: FileCheck2 },
        { label: 'Failed AI runs', value: overview.failedAiRuns.total, icon: Activity },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin overview"
        description="Read-only operational visibility across accounts, companies, jobs, applications, and AI pipelines."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load admin overview</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {!overview && !error ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-28" />
          ))}
        </div>
      ) : null}
      {overview ? (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => {
              const Icon = card.icon;
              return (
                <Card key={card.label}>
                  <CardHeader>
                    <CardDescription>{card.label}</CardDescription>
                    <CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle>
                    <CardAction>
                      <Icon className="size-4 text-muted-foreground" />
                    </CardAction>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
          <Card>
            <CardHeader>
              <CardDescription>Active AI pipelines</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{overview.activePipelines}</CardTitle>
              <CardAction>
                <Activity className="size-4 text-muted-foreground" />
              </CardAction>
            </CardHeader>
          </Card>
        </>
      ) : null}
    </div>
  );
}
