import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { SavedJobsView } from '@/features/candidate/saved-jobs-view';
import { CandidateProfileGate } from '@/features/candidate/candidate-profile-gate';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.savedJobs');
  return { title: t('title') };
}

export default function CandidateSavedJobsPage() {
  return (
    <CandidateProfileGate>
      <SavedJobsView />
    </CandidateProfileGate>
  );
}
