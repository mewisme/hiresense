'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@hiresense/ui/components/alert-dialog';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { Textarea } from '@hiresense/ui/components/textarea';
import { TableFilters } from '@/components/reui/table-filters';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import { RowActionsMenu } from '@/features/admin/row-actions-menu';
import type { AdminPage, AdminRecruiterRequestItem } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { ApiError, apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export function AdminRecruiterRequestsView() {
  const searchParams = useSearchParams();
  const targetRequestId = searchParams.get('requestId');
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const [items, setItems] = useState<AdminRecruiterRequestItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState(targetRequestId ? '' : 'PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const fetchRequests = useCallback(
    async (signal: AbortSignal) => {
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      if (targetRequestId) params.set('requestId', targetRequestId);
      if (status) params.set('status', status);
      const result = await apiRequest<AdminPage<AdminRecruiterRequestItem>>(
        `/api/admin/recruiter-requests?${params}`,
        { signal },
      );
      if (signal.aborted) return;
      setItems(result.items);
      setTotal(result.pagination.total);
    },
    [page, pageSize, status, targetRequestId],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; state is set when the request starts
    setLoading(true);
    setError(null);
    fetchRequests(controller.signal)
      .catch((loadError) => {
        if (!controller.signal.aborted)
          setError(loadError instanceof Error ? loadError.message : t('loadRequestsError'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [fetchRequests, refreshKey, t]);

  // New or decided requests reload the current list silently; review dialog state is untouched.
  useRealtimeInvalidation({
    key: `admin-recruiter-requests:${targetRequestId ?? ''}:${status}:${page}:${pageSize}`,
    topics: ['admin:recruiter-requests'],
    resources: ['recruiter-requests'],
    mode: 'collection',
    refresh: fetchRequests,
  });

  const columns: AppDataGridColumn<AdminRecruiterRequestItem>[] = [
    {
      id: 'requester',
      header: t('tableRequester'),
      size: 260,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 whitespace-normal py-1">
          <span className="font-medium break-all">{row.original.requester.email}</span>
          <span className="text-xs text-muted-foreground">
            {row.original.requester.emailVerifiedAt ? t('verifiedEmail') : t('unverifiedEmail')}
          </span>
          {targetRequestId && row.original.id === targetRequestId ? (
            <Badge variant="primary-light" className="w-fit">
              {t('linkedRequest')}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'company',
      header: t('tableCompany'),
      size: 320,
      cell: ({ row }) =>
        row.original.company ? (
          <div className="flex max-w-72 flex-col gap-0.5 whitespace-normal py-1">
            <span className="font-medium">{row.original.company.name}</span>
            <span
              className="truncate text-xs text-muted-foreground"
              title={row.original.company.description}
            >
              {row.original.company.description}
            </span>
            <span className="truncate text-xs">{row.original.company.websiteUrl}</span>
            <span className="truncate text-xs text-muted-foreground">
              {row.original.company.headquartersAddress}
            </span>
            <span className="text-xs text-muted-foreground">
              {format.employeeRange(
                row.original.company.companySizeMin,
                row.original.company.companySizeMax,
              )}
            </span>
          </div>
        ) : (
          <span className="text-xs text-destructive">{t('invalidSnapshot')}</span>
        ),
    },
    {
      id: 'industries',
      header: t('tableIndustries'),
      size: 240,
      cell: ({ row }) => (
        <div className="flex max-w-72 flex-wrap gap-1 py-1">
          {row.original.company?.industries.map((industry) => (
            <Badge key={industry} variant="outline">
              {industry}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: 'status',
      header: t('tableStatus'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          label={labels.roleRequestStatus(row.original.status)}
        />
      ),
    },
    {
      id: 'submitted',
      header: t('tableSubmitted'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('tableAction')}</span>,
      size: 200,
      cell: ({ row }) =>
        row.original.status === 'PENDING' ? (
          <RequestActions
            item={row.original}
            onChanged={() => setRefreshKey((value) => value + 1)}
            onStale={setStaleNotice}
          />
        ) : (
          <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {row.original.reviewedAt ? format.date(row.original.reviewedAt) : t('reviewed')}
            </span>
            <span className="max-w-48 truncate" title={row.original.decisionReason ?? undefined}>
              {row.original.decisionReason ?? t('noReason')}
            </span>
          </div>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('requestsTitle')} description={t('requestsDescription')} />
      {staleNotice ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{staleNotice}</AlertDescription>
        </Alert>
      ) : null}
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'status',
                label: t('tableStatus'),
                type: 'select',
                options: STATUSES.map((value) => ({
                  value,
                  label: labels.roleRequestStatus(value),
                })),
              },
            ]}
            values={{ status }}
            onChange={(values) => {
              setStatus(values.status ?? '');
              setPage(1);
            }}
          />
        }
      >
        <AppDataGrid
          columns={columns}
          data={items}
          getRowId={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={() => setRefreshKey((value) => value + 1)}
          minWidth={1100}
          pagination={{
            page,
            pageSize,
            total,
            onPageChange: setPage,
            onPageSizeChange: (size) => {
              setPageSize(size);
              setPage(1);
            },
          }}
          empty={
            <AdminEmpty
              icon={<ShieldCheck />}
              title={t('noRequestsFound')}
              description={t('noRequestsDescription')}
              onClearFilters={
                status
                  ? () => {
                      setStatus('');
                      setPage(1);
                    }
                  : undefined
              }
            />
          }
        />
      </AdminTableFrame>
    </div>
  );
}

function RequestActions({
  item,
  onChanged,
  onStale,
}: {
  item: AdminRecruiterRequestItem;
  onChanged: () => void;
  onStale: (message: string) => void;
}) {
  const t = useTranslations('admin');
  // The dialog reviews the row as it was when it was opened; a later list refresh must not
  // change which revision the decision is bound to.
  const [opened, setOpened] = useState<{
    decision: 'APPROVED' | 'REJECTED';
    item: AdminRecruiterRequestItem;
  } | null>(null);
  return (
    <>
      <RowActionsMenu
        actions={[
          {
            key: 'approve',
            label: t('approve'),
            onSelect: () => {
              onStale('');
              setOpened({ decision: 'APPROVED', item });
            },
          },
          {
            key: 'reject',
            label: t('reject'),
            destructive: true,
            onSelect: () => {
              onStale('');
              setOpened({ decision: 'REJECTED', item });
            },
          },
        ]}
      />
      {opened ? (
        <DecisionDialog
          item={opened.item}
          decision={opened.decision}
          open
          onOpenChange={(next) => {
            if (!next) setOpened(null);
          }}
          onChanged={onChanged}
          onStale={onStale}
        />
      ) : null}
    </>
  );
}

function DecisionDialog({
  item,
  decision,
  open,
  onOpenChange,
  onChanged,
  onStale,
}: {
  item: AdminRecruiterRequestItem;
  decision: 'APPROVED' | 'REJECTED';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
  onStale: (message: string) => void;
}) {
  const t = useTranslations('admin');
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approving = decision === 'APPROVED';
  const label = approving ? t('approve') : t('reject');

  async function submit() {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) return;
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/recruiter-requests/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          confirmation: approving ? 'APPROVE' : 'REJECT',
          reason: trimmedReason,
          expectedRevision: item.revision,
        }),
      });
      onOpenChange(false);
      setReason('');
      onChanged();
    } catch (submitError) {
      if (submitError instanceof ApiError && submitError.code === 'RECRUITER_REQUEST_CHANGED') {
        // Never retry with the newer revision: the admin has to read the new content first.
        onStale(getUserFacingError(submitError, t('approveRequestError')));
        onOpenChange(false);
        setReason('');
        onChanged();
        return;
      }
      setError(
        submitError instanceof Error
          ? submitError.message
          : approving
            ? t('approveRequestError')
            : t('rejectRequestError'),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) {
          setReason('');
          setError(null);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('requestDecisionTitle', { label, email: item.requester.email })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {approving
              ? t('approveRequestDescription', {
                  company: item.company?.name ?? t('requestedCompanyFallback'),
                })
              : t('rejectRequestDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t('reviewReasonPlaceholder')}
          maxLength={500}
          disabled={pending}
          aria-label={t('requestDecisionReasonLabel', { label })}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant={approving ? 'default' : 'destructive'}
            disabled={pending || reason.trim().length < 3}
            onClick={() => void submit()}
          >
            {pending
              ? t('pendingLabelEllipsis', { label })
              : approving
                ? t('confirmApprove')
                : t('confirmReject')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
