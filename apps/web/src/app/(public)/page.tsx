import type { Metadata } from 'next';
import { PublicHomeView } from '@/features/public/public-home-view';
import type {
  JobFacets,
  PublicCompaniesResponse,
  PublicJobsResponse,
} from '@/features/public/types';
import { publicApiServerRequest } from '@/lib/public-api-server';

export const metadata: Metadata = {
  title: 'Jobs and companies',
  description: 'Discover current jobs and companies hiring on HireSense.',
  alternates: { canonical: '/' },
};

export default async function Home() {
  const [jobs, facets, companies] = await Promise.all([
    publicApiServerRequest<PublicJobsResponse>('/api/jobs?limit=8'),
    publicApiServerRequest<JobFacets>('/api/discovery/job-facets'),
    publicApiServerRequest<PublicCompaniesResponse>('/api/public/companies?limit=6'),
  ]);
  return <PublicHomeView initialJobs={jobs} initialFacets={facets} initialCompanies={companies} />;
}
