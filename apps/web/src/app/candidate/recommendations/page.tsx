import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobRecommendationsView } from '@/features/candidate/job-recommendations-view';
import { CandidateProfileGate } from '@/features/candidate/candidate-profile-gate';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.recommendations');
  return { title: t('title') };
}

export default function CandidateRecommendationsPage() {
  return (
    <CandidateProfileGate>
      <JobRecommendationsView />
    </CandidateProfileGate>
  );
}
