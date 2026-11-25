import { AdminApplicationsView } from '@/features/admin/admin-applications-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.applications');
  return { title: t('title') };
}

export default function AdminApplicationsPage() {
  return <AdminApplicationsView />;
}
