import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CompanyHubView } from '@/features/recruiter/company-hub-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.companyDetail');
  return { title: t('title') };
}

export default async function RecruiterCompanyPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <CompanyHubView companyId={companyId} />;
}
