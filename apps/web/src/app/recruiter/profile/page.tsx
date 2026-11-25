import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { RecruiterProfileView } from '@/features/recruiter/recruiter-profile-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.profile');
  return { title: t('title') };
}

export default function RecruiterProfilePage() {
  return <RecruiterProfileView />;
}
