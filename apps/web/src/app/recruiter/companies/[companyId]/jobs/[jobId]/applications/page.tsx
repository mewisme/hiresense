import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicantsListView } from '@/features/recruiter/applicants-list-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.jobApplications');
  return { title: t('title') };
}

export default async function RecruiterApplicantsPage({
  params,
}: {
  params: Promise<{ companyId: string; jobId: string }>;
}) {
  const { companyId, jobId } = await params;
  return <ApplicantsListView companyId={companyId} jobId={jobId} />;
}
