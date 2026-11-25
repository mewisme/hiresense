import { AdminSkillsView } from '@/features/admin/admin-skills-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.skills');
  return { title: t('title') };
}

export default function AdminSkillsPage() {
  return <AdminSkillsView />;
}
