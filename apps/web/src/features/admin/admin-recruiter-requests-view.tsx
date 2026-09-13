'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { Textarea } from '@hiresense/ui/components/textarea';
import { PageHeader } from '@/components/page/page-header';
import type { AdminPage, AdminRecruiterRequestItem } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export function AdminRecruiterRequestsView() {
  const [items, setItems] = useState<AdminRecruiterRequestItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [status, setStatus] = useState('PENDING');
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
        const result = await apiRequest<AdminPage<AdminRecruiterRequestItem>>(
          `/api/admin/recruiter-requests?${params}`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load recruiter requests.',
          );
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
        title="Recruiter requests"
        description="Review candidate requests before recruiter access and company ownership are created."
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
            <SelectTrigger
              className="w-full sm:w-56"
              aria-label="Filter recruiter requests by status"
            >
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
          <AlertTitle>Unable to load recruiter requests</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheck />
            </EmptyMedia>
            <EmptyTitle>No recruiter requests found</EmptyTitle>
            <EmptyDescription>No request matches the selected status.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Requester</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Industries</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Submitted</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span className="font-medium">{item.requester.email}</span>
                      <span className="text-xs text-muted-foreground">
                        {item.requester.emailVerifiedAt ? 'Verified email' : 'Unverified email'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {item.company ? (
                      <div className="grid max-w-72 gap-0.5">
                        <span className="font-medium">{item.company.name}</span>
                        <span
                          className="truncate text-xs text-muted-foreground"
                          title={item.company.description}
                        >
                          {item.company.description}
                        </span>
                        <span className="truncate text-xs">{item.company.websiteUrl}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {item.company.headquartersAddress}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {item.company.companySizeMin}–{item.company.companySizeMax} employees
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-destructive">Invalid snapshot</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex max-w-72 flex-wrap gap-1">
                      {item.company?.industries.map((industry) => (
                        <Badge key={industry} variant="outline">
                          {industry}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={item.status === 'REJECTED' ? 'destructive' : 'secondary'}>
                      {item.status}
                    </Badge>
                  </TableCell>
                  <TableCell>{formatDate(item.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    {item.status === 'PENDING' ? (
                      <RequestActions
                        item={item}
                        onChanged={() => setRefreshKey((value) => value + 1)}
                      />
                    ) : (
                      <div className="grid justify-items-end gap-0.5 text-xs text-muted-foreground">
                        <span>{item.reviewedAt ? formatDate(item.reviewedAt) : 'Reviewed'}</span>
                        <span
                          className="max-w-64 truncate"
                          title={item.decisionReason ?? undefined}
                        >
                          {item.decisionReason ?? 'No reason'}
                        </span>
                      </div>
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

function RequestActions({
  item,
  onChanged,
}: {
  item: AdminRecruiterRequestItem;
  onChanged: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <DecisionDialog item={item} decision="REJECTED" onChanged={onChanged} />
      <DecisionDialog item={item} decision="APPROVED" onChanged={onChanged} />
    </div>
  );
}

function DecisionDialog({
  item,
  decision,
  onChanged,
}: {
  item: AdminRecruiterRequestItem;
  decision: 'APPROVED' | 'REJECTED';
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approving = decision === 'APPROVED';
  const label = approving ? 'Approve' : 'Reject';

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
        }),
      });
      setOpen(false);
      setReason('');
      onChanged();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : `Unable to ${label.toLowerCase()} recruiter request.`,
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
      <AlertDialogTrigger render={<Button size="sm" variant={approving ? 'default' : 'outline'} />}>
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {label} recruiter access for {item.requester.email}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {approving
              ? `This creates ${item.company?.name ?? 'the requested company'}, grants owner membership, and grants the recruiter role atomically.`
              : 'This records the rejection without creating a company or granting recruiter access.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Required review reason"
          maxLength={500}
          disabled={pending}
          aria-label={`${label} reason`}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={approving ? 'default' : 'destructive'}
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
