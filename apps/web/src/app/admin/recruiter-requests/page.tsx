import { AdminRecruiterRequestsView } from '@/features/admin/admin-recruiter-requests-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.recruiterRequests');
  return { title: t('title') };
}

export default function AdminRecruiterRequestsPage() {
  return <AdminRecruiterRequestsView />;
}
