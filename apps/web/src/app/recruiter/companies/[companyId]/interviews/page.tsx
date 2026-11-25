import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InterviewCalendarView } from '@/features/interviews/interview-calendar-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.interviews');
  return { title: t('title') };
}

export default async function RecruiterInterviewsPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <InterviewCalendarView audience="recruiter" companyId={companyId} />;
}
