'use client';

import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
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
import { PageHeader } from '@/components/page/page-header';
import type { AdminAiRunItem, AdminPage } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

const TYPES = ['RESUME_PARSE', 'JOB_INTELLIGENCE', 'APPLICATION_MATCH'] as const;
const STATUSES = ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'] as const;

export function AdminAiRunsView() {
  const [items, setItems] = useState<AdminAiRunItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page), limit: '20' });
        if (type) params.set('type', type);
        if (status) params.set('status', status);
        const result = await apiRequest<AdminPage<AdminAiRunItem>>(`/api/admin/ai-runs?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load AI runs.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, status, type]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI runs"
        description="Inspect pipeline status and failure metadata without exposing resume text, model output, embeddings, or match scores."
        action={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Select
              value={type || 'ALL'}
              onValueChange={(value) => {
                if (value != null) {
                  setType(value === 'ALL' ? '' : value);
                  setPage(1);
                }
              }}
            >
              <SelectTrigger className="w-full sm:w-52" aria-label="Filter AI runs by type">
                <SelectValue>{(value) => (value === 'ALL' ? 'All run types' : value)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All run types</SelectItem>
                {TYPES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={status || 'ALL'}
              onValueChange={(value) => {
                if (value != null) {
                  setStatus(value === 'ALL' ? '' : value);
                  setPage(1);
                }
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter AI runs by status">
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
          </div>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load AI runs</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Activity />
            </EmptyMedia>
            <EmptyTitle>No AI runs found</EmptyTitle>
            <EmptyDescription>No pipeline run matches the selected filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>Pipeline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={`${item.type}:${item.id}`}>
                  <TableCell>
                    <div className="font-medium">{item.type}</div>
                    <div
                      className="max-w-56 truncate font-mono text-xs text-muted-foreground"
                      title={item.targetId}
                    >
                      {item.targetId}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div>{item.pipelineVersion.code}</div>
                    <div className="text-xs text-muted-foreground">
                      v{item.pipelineVersion.semanticVersion}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{item.status}</Badge>
                  </TableCell>
                  <TableCell>{formatDateTime(item.createdAt)}</TableCell>
                  <TableCell className="max-w-72">
                    {item.errorCode ? (
                      <div>
                        <div className="font-mono text-xs">{item.errorCode}</div>
                        <div
                          className="truncate text-xs text-muted-foreground"
                          title={item.errorMessage ?? undefined}
                        >
                          {item.errorMessage ?? 'No error message'}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </TableCell>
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

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}
