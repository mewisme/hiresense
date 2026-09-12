'use client';

import { useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { PageHeader } from '@/components/page/page-header';
import type { AdminAuditEventItem, AdminPage } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

export function AdminAuditEventsView() {
  const [items, setItems] = useState<AdminAuditEventItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const result = await apiRequest<AdminPage<AdminAuditEventItem>>(
          `/api/admin/audit-events?page=${page}&limit=20`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load audit log.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Immutable operational events with actor and request correlation for sensitive administrative actions."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load audit log</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>No audit events</EmptyTitle>
            <EmptyDescription>
              Sensitive administrative actions will appear here once recorded.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <div className="min-w-0 overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Action</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Request</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Badge variant="outline">{item.action}</Badge>
                  </TableCell>
                  <TableCell>{item.actor?.email ?? 'System'}</TableCell>
                  <TableCell>
                    <div>{item.entityType ?? '-'}</div>
                    {item.entityId ? (
                      <div
                        className="max-w-40 truncate font-mono text-xs text-muted-foreground"
                        title={item.entityId}
                      >
                        {item.entityId}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {item.requestId ? (
                      <span
                        className="block max-w-40 truncate font-mono text-xs"
                        title={item.requestId}
                      >
                        {item.requestId}
                      </span>
                    ) : (
                      '-'
                    )}
                  </TableCell>
                  <TableCell className="max-w-64 truncate" title={auditReason(item) ?? undefined}>
                    {auditReason(item) ?? '-'}
                  </TableCell>
                  <TableCell>{formatDateTime(item.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      {totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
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
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function auditReason(item: AdminAuditEventItem) {
  const reason = item.metadata.reason;
  return typeof reason === 'string' ? reason : null;
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}
