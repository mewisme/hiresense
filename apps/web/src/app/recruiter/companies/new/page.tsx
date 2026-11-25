import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CompanyCreateView } from '@/features/recruiter/company-create-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.companyNew');
  return { title: t('title') };
}

export default function RecruiterCompanyCreatePage() {
  return <CompanyCreateView />;
}
