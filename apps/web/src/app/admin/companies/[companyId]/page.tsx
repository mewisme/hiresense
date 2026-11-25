import { AdminCompanyDetailView } from '@/features/admin/admin-company-detail-view';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.admin.companyDetail');
  return { title: t('title') };
}

export default async function AdminCompanyPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <AdminCompanyDetailView companyId={companyId} />;
}
