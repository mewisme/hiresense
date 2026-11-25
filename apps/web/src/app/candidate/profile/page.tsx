import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ProfileView } from '@/features/candidate/profile-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.profile');
  return { title: t('title') };
}

export default function CandidateProfilePage() {
  return <ProfileView />;
}
