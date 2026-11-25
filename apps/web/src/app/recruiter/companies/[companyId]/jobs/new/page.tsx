import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobCreateView } from '@/features/recruiter/job-create-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.jobNew');
  return { title: t('title') };
}

export default async function RecruiterJobCreatePage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <JobCreateView companyId={companyId} />;
}
