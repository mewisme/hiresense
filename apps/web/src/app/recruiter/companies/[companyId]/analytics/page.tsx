import { RecruiterAnalyticsView } from '@/features/recruiter/recruiter-analytics-view';

export default async function RecruiterAnalyticsPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  return <RecruiterAnalyticsView companyId={companyId} />;
}
