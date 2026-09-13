import { CompanyDetailView } from '@/features/public/company-detail-view';

export default async function CompanyDetailPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <CompanyDetailView companyId={companyId} />;
}
