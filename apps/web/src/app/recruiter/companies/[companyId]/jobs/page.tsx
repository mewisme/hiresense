import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobsManageView } from '@/features/recruiter/jobs-manage-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.jobs');
  return { title: t('title') };
}

export default async function RecruiterJobsPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <JobsManageView companyId={companyId} />;
}
