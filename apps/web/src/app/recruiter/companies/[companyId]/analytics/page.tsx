import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { RecruiterAnalyticsView } from '@/features/recruiter/recruiter-analytics-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.analytics');
  return { title: t('title') };
}

export default async function RecruiterAnalyticsPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <RecruiterAnalyticsView companyId={companyId} />;
}
