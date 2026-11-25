import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { RecruiterApplicationResultView } from '@/features/matching/recruiter-application-result-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.applicationDetail');
  return { title: t('title') };
}

export default async function RecruiterApplicationPage({
  params,
}: {
  params: Promise<{ companyId: string; applicationId: string }>;
}) {
  const { companyId, applicationId } = await params;
  return <RecruiterApplicationResultView companyId={companyId} applicationId={applicationId} />;
}
