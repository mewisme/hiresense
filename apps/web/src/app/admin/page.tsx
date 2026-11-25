import { AdminOverviewView } from '@/features/admin/admin-overview-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.overview');
  return { title: t('title') };
}

export default function AdminPage() {
  return <AdminOverviewView />;
}
