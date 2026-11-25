import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicantsListView } from '@/features/recruiter/applicants-list-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.recruiter.applicationsInbox');
  return { title: t('title') };
}

export default function RecruiterApplicationsInboxPage() {
  return <ApplicantsListView scope={{ kind: 'ALL' }} />;
}
