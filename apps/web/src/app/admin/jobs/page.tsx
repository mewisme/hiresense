import { AdminJobsView } from '@/features/admin/admin-jobs-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.jobs');
  return { title: t('title') };
}

export default function AdminJobsPage() {
  return <AdminJobsView />;
}
