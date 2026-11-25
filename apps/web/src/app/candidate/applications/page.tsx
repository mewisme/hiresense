import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicationsListView } from '@/features/candidate/applications-list-view';
import { CandidateProfileGate } from '@/features/candidate/candidate-profile-gate';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.applications');
  return { title: t('title') };
}

export default function CandidateApplicationsPage() {
  return (
    <CandidateProfileGate>
      <ApplicationsListView />
    </CandidateProfileGate>
  );
}
