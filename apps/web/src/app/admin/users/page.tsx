import { AdminUsersView } from '@/features/admin/admin-users-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.users');
  return { title: t('title') };
}

export default function AdminUsersPage() {
  return <AdminUsersView />;
}
