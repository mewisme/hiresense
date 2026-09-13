import type { Metadata } from 'next';
import { CompanyDetailView } from '@/features/public/company-detail-view';
import type { PublicCompany, PublicJobsResponse } from '@/features/public/types';
import { publicApiServerRequest, publicCanonicalUrl, safeJsonLd } from '@/lib/public-api-server';

function descriptionFor(company: PublicCompany) {
  return (
    company.description ??
    company.headquartersAddress ??
    `View active jobs at ${company.name}.`
  )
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
  const company = await loadCompany(companyId);
  if (!company) return { title: 'Company', alternates: { canonical: `/companies/${companyId}` } };
  return {
    title: `${company.name} jobs`,
    description: descriptionFor(company),
    alternates: { canonical: `/companies/${company.id}` },
    openGraph: {
      type: 'website',
      url: publicCanonicalUrl(`/companies/${company.id}`),
      title: `${company.name} jobs`,
      description: descriptionFor(company),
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
