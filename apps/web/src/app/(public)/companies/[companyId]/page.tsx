import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CompanyDetailView } from '@/features/public/company-detail-view';
import type { PublicCompany, PublicJobsResponse } from '@/features/public/types';
import { publicApiServerRequest, publicCanonicalUrl, safeJsonLd } from '@/lib/public-api-server';

function descriptionFor(company: PublicCompany, fallback: string) {
  return (company.description ?? company.headquartersAddress ?? fallback)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

async function loadCompany(companyId: string) {
  return publicApiServerRequest<PublicCompany>(
    `/api/public/companies/${encodeURIComponent(companyId)}`,
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ companyId: string }>;
}): Promise<Metadata> {
  const { companyId } = await params;
  const t = await getTranslations('metadata.companyDetail');
  const company = await loadCompany(companyId);
  if (!company)
    return { title: t('fallbackTitle'), alternates: { canonical: `/companies/${companyId}` } };
  const title = t('title', { company: company.name });
  const description = descriptionFor(company, t('fallbackDescription', { company: company.name }));
  return {
    title,
    description,
    alternates: { canonical: `/companies/${company.id}` },
    openGraph: {
      type: 'website',
      url: publicCanonicalUrl(`/companies/${company.id}`),
      title,
      description,
    },
  };
}

function organizationJsonLd(company: PublicCompany) {
  const numberOfEmployees =
    company.companySizeMin != null || company.companySizeMax != null
      ? {
          '@type': 'QuantitativeValue',
          ...(company.companySizeMin != null ? { minValue: company.companySizeMin } : {}),
          ...(company.companySizeMax != null ? { maxValue: company.companySizeMax } : {}),
        }
      : null;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: company.name,
    url: publicCanonicalUrl(`/companies/${company.id}`),
    ...(company.description ? { description: company.description } : {}),
    ...(company.websiteUrl ? { sameAs: company.websiteUrl } : {}),
    ...(company.headquartersAddress
      ? { address: { '@type': 'PostalAddress', streetAddress: company.headquartersAddress } }
      : {}),
    ...(numberOfEmployees ? { numberOfEmployees } : {}),
    ...(company.industries.length > 0
      ? { industry: company.industries.map((industry) => industry.name) }
      : {}),
  };
}

export default async function CompanyDetailPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const [company, jobs] = await Promise.all([
    loadCompany(companyId),
    publicApiServerRequest<PublicJobsResponse>(
      `/api/public/companies/${encodeURIComponent(companyId)}/jobs?limit=12`,
    ),
  ]);
  return (
    <>
      {company ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(organizationJsonLd(company)) }}
        />
      ) : null}
      <CompanyDetailView companyId={companyId} initialCompany={company} initialJobs={jobs} />
    </>
  );
}
