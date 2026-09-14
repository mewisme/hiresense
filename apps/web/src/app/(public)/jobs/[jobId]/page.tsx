import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobDetailView } from '@/features/public/job-detail-view';
import type { PublicJobListItem } from '@/features/public/types';
import { publicApiServerRequest, publicCanonicalUrl, safeJsonLd } from '@/lib/public-api-server';

function descriptionFor(job: PublicJobListItem) {
  return (job.version.summary ?? job.version.description).replace(/\s+/g, ' ').trim().slice(0, 180);
}

async function loadJob(jobId: string) {
  return publicApiServerRequest<PublicJobListItem>(`/api/jobs/${encodeURIComponent(jobId)}`);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ jobId: string }>;
}): Promise<Metadata> {
  const { jobId } = await params;
  const t = await getTranslations('metadata.jobDetail');
  const job = await loadJob(jobId);
  if (!job) return { title: t('fallbackTitle'), alternates: { canonical: `/jobs/${jobId}` } };
  const title = t('title', { job: job.version.title, company: job.company.name });
  return {
    title,
    description: descriptionFor(job),
    alternates: { canonical: `/jobs/${job.id}` },
    openGraph: {
      type: 'website',
      url: publicCanonicalUrl(`/jobs/${job.id}`),
      title,
      description: descriptionFor(job),
    },
  };
}

function jobPostingJsonLd(job: PublicJobListItem) {
  const locations = job.version.locations.map((location) => ({
    '@type': 'Place',
    address: {
      '@type': 'PostalAddress',
      ...(location.city
        ? { addressLocality: location.city }
        : { streetAddress: location.displayName }),
      ...(location.region ? { addressRegion: location.region } : {}),
      ...(location.countryCode ? { addressCountry: location.countryCode } : {}),
    },
  }));
  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.version.title,
    description: job.version.description,
    identifier: { '@type': 'PropertyValue', name: 'HireSense', value: job.id },
    url: publicCanonicalUrl(`/jobs/${job.id}`),
    ...((job.version.publishedAt ?? job.firstPublishedAt)
      ? { datePosted: job.version.publishedAt ?? job.firstPublishedAt }
      : {}),
    ...(job.version.applicationDeadline ? { validThrough: job.version.applicationDeadline } : {}),
    ...(job.version.employmentType ? { employmentType: job.version.employmentType } : {}),
    hiringOrganization: {
      '@type': 'Organization',
      name: job.company.name,
      url: publicCanonicalUrl(`/companies/${job.company.id}`),
      ...(job.company.websiteUrl ? { sameAs: job.company.websiteUrl } : {}),
    },
    ...(locations.length > 0 ? { jobLocation: locations } : {}),
    ...(job.version.skills.length > 0
      ? { skills: job.version.skills.map((skill) => skill.name).join(', ') }
      : {}),
  };
}

export default async function JobDetailPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const [job, related] = await Promise.all([
    loadJob(jobId),
    publicApiServerRequest<{ items: PublicJobListItem[] }>(
      `/api/jobs/${encodeURIComponent(jobId)}/related`,
    ),
  ]);
  return (
    <>
      {job ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jobPostingJsonLd(job)) }}
        />
      ) : null}
      <JobDetailView jobId={jobId} initialJob={job} initialRelated={related?.items ?? []} />
    </>
  );
}
