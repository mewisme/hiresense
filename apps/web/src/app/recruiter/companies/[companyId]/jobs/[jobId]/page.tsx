import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobDetailManageView } from '@/features/recruiter/job-detail-manage-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.jobDetail');
  return { title: t('title') };
}

export default async function RecruiterJobDetailPage({
  params,
}: {
  params: Promise<{ companyId: string; jobId: string }>;
}) {
  const { companyId, jobId } = await params;
  return <JobDetailManageView companyId={companyId} jobId={jobId} />;
}
