import { AdminCompaniesView } from '@/features/admin/admin-companies-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.companies');
  return { title: t('title') };
}

export default function AdminCompaniesPage() {
  return <AdminCompaniesView />;
}
