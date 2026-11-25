import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CompaniesView } from '@/features/recruiter/companies-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.companies');
  return { title: t('title') };
}

export default function RecruiterCompaniesPage() {
  return <CompaniesView />;
}
