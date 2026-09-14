import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { JobsListView } from '@/features/public/jobs-list-view';
import type { JobFacets, PublicJobsResponse } from '@/features/public/types';
import { publicApiServerRequest } from '@/lib/public-api-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.jobs');
  return { title: t('title'), description: t('description'), alternates: { canonical: '/jobs' } };
}

const QUERY_KEYS = [
  'q',
  'companyId',
  'industryId',
  'location',
  'employmentType',
  'workplaceType',
  'skillId',
  'experienceMinMonths',
  'experienceMaxMonths',
  'salaryCurrency',
  'salaryMin',
  'sort',
  'page',
] as const;

function queryStringFrom(searchParams: Record<string, string | string[] | undefined>) {
  const params = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = searchParams[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (first?.trim()) params.set(key, first.trim());
  }
  return params.toString();
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const queryString = queryStringFrom(await searchParams);
  const apiParams = new URLSearchParams(queryString);
  apiParams.set('limit', '20');
  const [result, facets] = await Promise.all([
    publicApiServerRequest<PublicJobsResponse>(`/api/jobs?${apiParams}`),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
  ]);
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1200px] space-y-4 px-4 py-8 sm:px-6">
          <Skeleton className="h-24" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      }
    >
      <JobsListView
        initialResult={result}
        initialFacets={facets}
        initialQueryString={queryString}
      />
    </Suspense>
  );
}
