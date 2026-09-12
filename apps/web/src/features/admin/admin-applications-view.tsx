'use client';

import { useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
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
import type { AdminApplicationItem, AdminPage } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

export function AdminApplicationsView() {
  const [items, setItems] = useState<AdminApplicationItem[]>([]);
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
        const result = await apiRequest<AdminPage<AdminApplicationItem>>(
          `/api/admin/applications?page=${page}&limit=20`,
        );
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load applications.');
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
        title="Applications"
        description="Inspect recruitment state and pipeline health without exposing resume content, evidence, or match scores."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load applications</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileCheck2 />
            </EmptyMedia>
            <EmptyTitle>No applications found</EmptyTitle>
            <EmptyDescription>No application records are available.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Candidate</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>AI run</TableHead>
                <TableHead>Applied</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="font-medium">{item.candidateProfile.fullName}</div>
                    <div className="text-xs text-muted-foreground">
                      {item.candidateProfile.user.email}
                    </div>
                  </TableCell>
                  <TableCell>{item.jobVersion.title}</TableCell>
                  <TableCell>{item.job.company.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{item.currentStage.name}</Badge>
                  </TableCell>
                  <TableCell>
                    {item.currentMatchRun ? (
                      <div>
                        <Badge variant="secondary">{item.currentMatchRun.status}</Badge>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {item.currentMatchRun.pipelineVersion.code}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Not run</span>
                    )}
                  </TableCell>
                  <TableCell>{formatDate(item.appliedAt)}</TableCell>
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

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}
