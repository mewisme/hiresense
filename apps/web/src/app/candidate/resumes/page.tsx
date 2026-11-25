import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ResumesView } from '@/features/candidate/resumes-view';
import { CandidateProfileGate } from '@/features/candidate/candidate-profile-gate';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.resumes');
  return { title: t('title') };
}

export default function CandidateResumesPage() {
  return (
    <CandidateProfileGate>
      <ResumesView />
    </CandidateProfileGate>
  );
}
