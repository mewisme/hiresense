import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateHomeView } from '@/features/candidate/candidate-home-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.home');
  return { title: t('title') };
}

export default function CandidateHomePage() {
  return <CandidateHomeView />;
}
