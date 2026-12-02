'use client';

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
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
import { Badge } from '@/components/reui/badge';
import { Textarea } from '@hiresense/ui/components/textarea';
import { TableFilters } from '@/components/reui/table-filters';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/page/page-header';
import { toast } from '@hiresense/ui/components/toast';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AdminTableFrame } from '@/features/admin/admin-table-frame';
import { RowActionsMenu } from '@/features/admin/row-actions-menu';
import type { AdminPage, AdminUserItem, AdminUserStatusResult } from '@/features/admin/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, useAuthSession } from '@/lib/api-client';

const STATUSES = ['ACTIVE', 'DISABLED', 'PENDING_VERIFICATION', 'DELETED'] as const;

export function AdminUsersView() {
  const t = useTranslations('admin');
  const format = useAppFormatters();
  const labels = useDomainLabels({ showUnknownCodes: true });
  const session = useAuthSession();
  const [items, setItems] = useState<AdminUserItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
        if (status) params.set('status', status);
        const result = await apiRequest<AdminPage<AdminUserItem>>(`/api/admin/users?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : t('loadUsersError'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, refreshKey, status, t]);

  const columns: AppDataGridColumn<AdminUserItem>[] = [
    {
      id: 'email',
      header: t('tableEmail'),
      size: 280,
      cell: ({ row }) => (
        <span className="font-medium whitespace-normal break-all">{row.original.email}</span>
      ),
    },
    {
      id: 'roles',
      header: t('tableRoles'),
      size: 200,
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {row.original.roles.map((role) => (
            <Badge key={role} variant="outline">
              {labels.membershipRole(role)}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: 'status',
      header: t('tableStatus'),
      size: 160,
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} label={labels.userStatus(row.original.status)} />
      ),
    },
    {
      id: 'created',
      header: t('tableCreated'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: 'lastLogin',
      header: t('tableLastLogin'),
      size: 130,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {row.original.lastLoginAt ? format.date(row.original.lastLoginAt) : t('never')}
        </span>
      ),
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('tableAction')}</span>,
      size: 80,
      cell: ({ row }) =>
        row.original.id === session?.user.id ? (
          <span className="text-xs text-muted-foreground">{t('currentAdmin')}</span>
        ) : (
          <UserStatusAction
            item={row.original}
            onChanged={() => setRefreshKey((value) => value + 1)}
          />
        ),
    },
  ];

  function clearFilters() {
    setStatus('');
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('usersTitle')} description={t('usersDescription')} />
      <AdminTableFrame
        toolbar={
          <TableFilters
            fields={[
              {
                id: 'status',
                label: t('tableStatus'),
                type: 'select',
                options: STATUSES.map((value) => ({ value, label: labels.userStatus(value) })),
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
          minWidth={900}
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
              icon={<Users />}
              title={t('noUsersFound')}
              description={t('noUsersDescription')}
              onClearFilters={status ? clearFilters : undefined}
            />
          }
        />
      </AdminTableFrame>
    </div>
  );
}

function UserStatusAction({ item, onChanged }: { item: AdminUserItem; onChanged: () => void }) {
  const t = useTranslations('admin');
  const canDisable = item.status === 'ACTIVE' || item.status === 'PENDING_VERIFICATION';
  const canEnable = item.status === 'DISABLED';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canDisable && !canEnable)
    return <span className="text-xs text-muted-foreground">{t('unavailable')}</span>;
  const enabling = canEnable;
  const label = enabling ? t('enable') : t('disable');

  async function submit() {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) return;
    setPending(true);
    setError(null);
    try {
      const result = await apiRequest<AdminUserStatusResult>(`/api/admin/users/${item.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: enabling ? 'ACTIVE' : 'DISABLED',
          confirmation: enabling ? 'ENABLE' : 'DISABLE',
          reason: trimmedReason,
        }),
      });
      setOpen(false);
      setReason('');
      const companyIds = result.warnings
        .filter((warning) => warning.code === 'COMPANY_WITHOUT_OWNER')
        .flatMap((warning) => warning.companyIds);
      if (companyIds.length > 0)
        toast.add({
          type: 'warning',
          title: t('companyWithoutOwnerTitle'),
          description: t('companyWithoutOwnerDescription', {
            count: companyIds.length,
            companies: companyIds.join(', '),
          }),
        });
      onChanged();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : enabling
            ? t('enableUserError')
            : t('disableUserError'),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <RowActionsMenu
        actions={[{ key: 'status', label, destructive: !enabling, onSelect: () => setOpen(true) }]}
      />
      <AlertDialog
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) {
            setReason('');
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('userActionTitle', { label, email: item.email })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {enabling ? t('enableUserDescription') : t('disableUserDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('reasonPlaceholder')}
            maxLength={500}
            disabled={pending}
            aria-label={t('userActionReasonLabel', { label })}
          />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant={enabling ? 'default' : 'destructive'}
              disabled={pending || reason.trim().length < 3}
              onClick={() => void submit()}
            >
              {pending
                ? t('pendingLabelEllipsis', { label })
                : enabling
                  ? t('confirmEnable')
                  : t('confirmDisable')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
