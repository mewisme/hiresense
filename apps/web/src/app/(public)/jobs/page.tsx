import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { JobsListView } from '@/features/public/jobs-list-view';
import type { JobFacets, PublicJobsResponse } from '@/features/public/types';
import { publicApiServerRequest, publicResultData } from '@/lib/public-api-server';
import {
  loadJobQuery,
  publicJobsApiQuery,
  serializeJobQuery,
} from '@/features/public/public-list-query';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.jobs');
  return { title: t('title'), description: t('description'), alternates: { canonical: '/jobs' } };
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const queryString = serializeJobQuery(await loadJobQuery(searchParams));
  const apiParams = new URLSearchParams(publicJobsApiQuery(queryString));
  apiParams.set('limit', '20');
  const [result, facets] = await Promise.all([
    publicApiServerRequest<PublicJobsResponse>(`/api/jobs?${apiParams}`),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
  ]);
  return (
    <Suspense
      fallback={
        <div className="layout-container flex flex-col gap-4 px-4 py-8 sm:px-6">
          <Skeleton className="h-24" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      }
    >
      <JobsListView
        initialResult={publicResultData(result)}
        initialFacets={publicResultData(facets)}
        initialQueryString={queryString}
      />
    </Suspense>
  );
}
