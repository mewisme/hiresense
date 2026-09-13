'use client';

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@hiresense/ui/components/alert-dialog';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Textarea } from '@hiresense/ui/components/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { PageHeader } from '@/components/page/page-header';
import type { AdminPage, AdminUserItem } from '@/features/admin/types';
import { apiRequest, useAuthSession } from '@/lib/api-client';

const STATUSES = ['ACTIVE', 'DISABLED', 'PENDING_VERIFICATION', 'DELETED'] as const;

export function AdminUsersView() {
  const session = useAuthSession();
  const [items, setItems] = useState<AdminUserItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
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
        const params = new URLSearchParams({ page: String(page), limit: '20' });
        if (status) params.set('status', status);
        const result = await apiRequest<AdminPage<AdminUserItem>>(`/api/admin/users?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load users.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, refreshKey, status]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="Inspect account status and global roles without exposing credentials or session material."
        action={
          <Select
            value={status || 'ALL'}
            onValueChange={(value) => {
              if (value != null) {
                setStatus(value === 'ALL' ? '' : value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger className="w-full sm:w-56" aria-label="Filter users by status">
              <SelectValue>{(value) => (value === 'ALL' ? 'All statuses' : value)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All statuses</SelectItem>
              {STATUSES.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load users</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Users />
            </EmptyMedia>
            <EmptyTitle>No users found</EmptyTitle>
            <EmptyDescription>No account matches the selected status.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Last login</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.email}</TableCell>
                  <TableCell className="space-x-1">
                    {item.roles.map((role) => (
                      <Badge key={role} variant="outline">
                        {role}
                      </Badge>
                    ))}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{item.status}</Badge>
                  </TableCell>
                  <TableCell>{formatDate(item.createdAt)}</TableCell>
                  <TableCell>{item.lastLoginAt ? formatDate(item.lastLoginAt) : 'Never'}</TableCell>
                  <TableCell className="text-right">
                    {item.id === session?.user.id ? (
                      <span className="text-xs text-muted-foreground">Current admin</span>
                    ) : (
                      <UserStatusAction
                        item={item}
                        onChanged={() => setRefreshKey((value) => value + 1)}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
    </div>
  );
}

function UserStatusAction({ item, onChanged }: { item: AdminUserItem; onChanged: () => void }) {
  const canDisable = item.status === 'ACTIVE' || item.status === 'PENDING_VERIFICATION';
  const canEnable = item.status === 'DISABLED';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canDisable && !canEnable)
    return <span className="text-xs text-muted-foreground">Unavailable</span>;
  const enabling = canEnable;
  const label = enabling ? 'Enable' : 'Disable';

  async function submit() {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) return;
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${item.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: enabling ? 'ACTIVE' : 'DISABLED',
          confirmation: enabling ? 'ENABLE' : 'DISABLE',
          reason: trimmedReason,
        }),
      });
      setOpen(false);
      setReason('');
      onChanged();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : `Unable to ${label.toLowerCase()} user.`,
      );
    } finally {
      setPending(false);
    }
  }

  return (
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
      <AlertDialogTrigger
        render={<Button variant={enabling ? 'outline' : 'destructive'} size="sm" />}
      >
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {label} {item.email}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {enabling
              ? 'The account can authenticate again, but previously revoked sessions stay revoked.'
              : 'The account is blocked immediately and all active sessions are revoked.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Required operational reason"
          maxLength={500}
          disabled={pending}
          aria-label={`${label} reason`}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={enabling ? 'default' : 'destructive'}
            disabled={pending || reason.trim().length < 3}
            onClick={() => void submit()}
          >
            {pending ? `${label}...` : `Confirm ${label.toLowerCase()}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

function Pagination({
  page,
  totalPages,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page} of {totalPages}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}
