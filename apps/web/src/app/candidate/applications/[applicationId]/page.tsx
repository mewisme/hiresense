import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateApplicationResultView } from '@/features/matching/candidate-application-result-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.applicationDetail');
  return { title: t('title') };
}

export default async function CandidateApplicationPage({
  params,
}: {
  params: Promise<{ applicationId: string }>;
}) {
  const { applicationId } = await params;
  return <CandidateApplicationResultView applicationId={applicationId} />;
}
