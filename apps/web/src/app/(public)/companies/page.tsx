import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CompaniesListView } from '@/features/public/companies-list-view';
import type { JobFacets, PublicCompaniesResponse } from '@/features/public/types';
import { publicApiServerRequest } from '@/lib/public-api-server';

export const metadata: Metadata = {
  title: 'Companies',
  description: 'Browse companies with active jobs on HireSense.',
  alternates: { canonical: '/companies' },
};

function queryStringFrom(searchParams: Record<string, string | string[] | undefined>) {
  const params = new URLSearchParams();
  for (const key of ['q', 'industryId', 'location', 'page'] as const) {
    const value = searchParams[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (first?.trim()) params.set(key, first.trim());
  }
  return params.toString();
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const queryString = queryStringFrom(await searchParams);
  const apiParams = new URLSearchParams(queryString);
  apiParams.set('limit', '20');
  const [result, facets] = await Promise.all([
    publicApiServerRequest<PublicCompaniesResponse>(`/api/public/companies?${apiParams}`),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
  ]);
  return (
    <Suspense fallback={null}>
      <CompaniesListView
        initialResult={result}
        initialFacets={facets}
        initialQueryString={queryString}
      />
    </Suspense>
  );
}
