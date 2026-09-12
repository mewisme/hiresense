import { AdminCompanyDetailView } from '@/features/admin/admin-company-detail-view';

export default async function AdminCompanyPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <AdminCompanyDetailView companyId={companyId} />;
}
