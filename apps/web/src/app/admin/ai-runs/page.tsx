import { AdminAiRunsView } from '@/features/admin/admin-ai-runs-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.aiRuns');
  return { title: t('title') };
}

export default function AdminAiRunsPage() {
  return <AdminAiRunsView />;
}
