import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminOperationsView } from '@/features/admin/admin-operations-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.operations');
  return { title: t('title') };
}

export default function AdminOperationsPage() {
  return <AdminOperationsView />;
}
