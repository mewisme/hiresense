import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PublicHomeView } from '@/features/public/public-home-view';
import type {
  JobFacets,
  PublicCompaniesResponse,
  PublicJobsResponse,
} from '@/features/public/types';
import { publicApiServerRequest, publicResultData } from '@/lib/public-api-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.home');
  return { title: t('title'), description: t('description'), alternates: { canonical: '/' } };
}

export default async function Home() {
  const [jobs, facets, companies] = await Promise.all([
    publicApiServerRequest<PublicJobsResponse>('/api/jobs?limit=8'),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
    publicApiServerRequest<PublicCompaniesResponse>('/api/public/companies?limit=6'),
  ]);
  return (
    <PublicHomeView
      initialJobs={publicResultData(jobs)}
      initialFacets={publicResultData(facets)}
      initialCompanies={publicResultData(companies)}
    />
  );
}
