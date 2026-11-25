import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { RecruiterHomeView } from '@/features/recruiter/recruiter-home-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.home');
  return { title: t('title') };
}

export default function RecruiterHomePage() {
  return <RecruiterHomeView />;
}
