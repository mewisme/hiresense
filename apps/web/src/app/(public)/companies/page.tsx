import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { CompaniesListView } from '@/features/public/companies-list-view';
import type { JobFacets, PublicCompaniesResponse } from '@/features/public/types';
import { publicApiServerRequest, publicResultData } from '@/lib/public-api-server';
import { loadCompanyQuery, serializeCompanyQuery } from '@/features/public/public-list-query';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.companies');
  return {
    title: t('title'),
    description: t('description'),
    alternates: { canonical: '/companies' },
  };
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const queryString = serializeCompanyQuery(await loadCompanyQuery(searchParams));
  const apiParams = new URLSearchParams(queryString);
  apiParams.set('limit', '20');
  const [result, facets] = await Promise.all([
    publicApiServerRequest<PublicCompaniesResponse>(`/api/public/companies?${apiParams}`),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
  ]);
  return (
    <Suspense fallback={null}>
      <CompaniesListView
        initialResult={publicResultData(result)}
        initialFacets={publicResultData(facets)}
        initialQueryString={queryString}
      />
    </Suspense>
  );
}
