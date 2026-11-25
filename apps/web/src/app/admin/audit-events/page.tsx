import { AdminAuditEventsView } from '@/features/admin/admin-audit-events-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.auditEvents');
  return { title: t('title') };
}

export default function AdminAuditEventsPage() {
  return <AdminAuditEventsView />;
}
