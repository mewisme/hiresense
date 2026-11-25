import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateProfileGate } from '@/features/candidate/candidate-profile-gate';
import { InterviewCalendarView } from '@/features/interviews/interview-calendar-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.interviews');
  return { title: t('title') };
}

export default function CandidateInterviewsPage() {
  return (
    <CandidateProfileGate>
      <InterviewCalendarView audience="candidate" />
    </CandidateProfileGate>
  );
}
