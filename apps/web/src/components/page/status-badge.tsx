import { Badge } from '@/components/reui/badge';

type StatusVariant =
  'success-light' | 'info-light' | 'warning-light' | 'destructive-light' | 'outline';

const statusVariants: Record<string, StatusVariant> = {
  MATCHED: 'success-light',
  SUCCEEDED: 'success-light',
  HIRED: 'success-light',
  ACTIVE: 'success-light',
  PUBLISHED: 'success-light',
  VERIFIED: 'success-light',
  COMPLETED: 'success-light',
  READY: 'success-light',
  OFFER: 'success-light',
  SCHEDULED: 'info-light',
  SCREENING: 'info-light',
  SHORTLISTED: 'info-light',
  INTERVIEW: 'info-light',
  PROCESSING: 'info-light',
  PARTIAL: 'warning-light',
  PENDING: 'warning-light',
  UNKNOWN: 'warning-light',
  MISSING: 'destructive-light',
  FAILED: 'destructive-light',
  REJECTED: 'destructive-light',
  DISABLED: 'destructive-light',
  APPLIED: 'outline',
  WITHDRAWN: 'outline',
  CLOSED: 'outline',
  DRAFT: 'outline',
  CANCELLED: 'outline',
};

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  return (
    <Badge variant={statusVariants[status.toUpperCase()] ?? 'outline'} className={className}>
      {label ?? status}
    </Badge>
  );
}
