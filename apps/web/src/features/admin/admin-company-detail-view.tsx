'use client';

import Link from 'next/link';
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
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
import type { AdminCompanyDetail } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

export function AdminCompanyDetailView({ companyId }: { companyId: string }) {
  const [company, setCompany] = useState<AdminCompanyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AdminCompanyDetail>(`/api/admin/companies/${companyId}`)
      .then((result) => {
        if (!cancelled) setCompany(result);
      })
      .catch((loadError) => {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load company.');
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, refreshKey]);

  if (!company && !error)
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-96 max-w-full" />
        <Skeleton className="h-72" />
      </div>
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title={company?.name ?? 'Company'}
        description="Inspect company lifecycle state and membership authorization metadata."
        action={
          <div className="grid w-full gap-2 sm:flex sm:w-auto sm:items-center">
            {company ? (
              <CompanyStatusAction
                company={company}
                onChanged={() => setRefreshKey((value) => value + 1)}
              />
            ) : null}
            <Button
              nativeButton={false}
              variant="outline"
              render={<Link href="/admin/companies" />}
            >
              Back to companies
            </Button>
          </div>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load company</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {company ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{company.name}</CardTitle>
              <CardDescription>{company.slug}</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center gap-2 text-sm">
              <Badge variant="secondary">{company.status}</Badge>
              <span className="text-muted-foreground">Created {formatDate(company.createdAt)}</span>
            </CardContent>
          </Card>
          {company.memberships.length === 0 ? (
            <Empty className="min-h-64 border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users />
                </EmptyMedia>
                <EmptyTitle>No members</EmptyTitle>
                <EmptyDescription>
                  This company currently has no membership records.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Membership</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Last login</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {company.memberships.map((membership) => (
                    <TableRow key={membership.id}>
                      <TableCell className="font-medium">{membership.user.email}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{membership.role}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{membership.status}</Badge>
                      </TableCell>
                      <TableCell>{membership.user.status}</TableCell>
                      <TableCell>
                        {membership.user.lastLoginAt
                          ? formatDate(membership.user.lastLoginAt)
                          : 'Never'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function CompanyStatusAction({
  company,
  onChanged,
}: {
  company: AdminCompanyDetail;
  onChanged: () => void;
}) {
  const canSuspend = company.status === 'ACTIVE';
  const canReactivate = company.status === 'SUSPENDED';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canSuspend && !canReactivate) return null;
  const reactivating = canReactivate;
  const label = reactivating ? 'Reactivate' : 'Suspend';

  async function submit() {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) return;
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/companies/${company.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: reactivating ? 'ACTIVE' : 'SUSPENDED',
          confirmation: reactivating ? 'REACTIVATE' : 'SUSPEND',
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
          : `Unable to ${label.toLowerCase()} company.`,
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
        render={<Button variant={reactivating ? 'outline' : 'destructive'} size="sm" />}
      >
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {label} {company.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {reactivating
              ? 'Members regain access according to their existing membership roles.'
              : 'Members immediately lose access to this company while their accounts and memberships remain intact.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Required operational reason"
          maxLength={500}
          disabled={pending}
          aria-label={`${label} company reason`}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={reactivating ? 'default' : 'destructive'}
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
