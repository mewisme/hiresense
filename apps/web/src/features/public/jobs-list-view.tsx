'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Search } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@hiresense/ui/components/input-group';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import type { PublicJobListItem } from '@/features/candidate/types';
import { apiRequest } from '@/lib/api-client';

export function JobsListView() {
  const [items, setItems] = useState<PublicJobListItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        const result = await apiRequest<{ items: PublicJobListItem[] }>(
          params.size ? `/api/jobs?${params}` : '/api/jobs',
        );
        if (!cancelled) setItems(result.items);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load jobs.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [query]);

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-8 sm:px-6 md:py-10">
      <div className="flex flex-col gap-4 border-b pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Job discovery</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
            Find your next opportunity
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Browse published HireSense jobs without signing in. Authentication is only required for
            personal actions such as applying.
          </p>
        </div>
        <InputGroup className="w-full md:w-96">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Job title, company, or keyword"
            aria-label="Search jobs"
          />
        </InputGroup>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load jobs</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BriefcaseBusiness />
            </EmptyMedia>
            <EmptyTitle>No jobs found</EmptyTitle>
            <EmptyDescription>
              {query.trim()
                ? 'No published roles match your current search.'
                : 'There are no published roles available yet.'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <ItemGroup className="gap-2">
          {items.map((job) => (
            <Item
              key={job.id}
              variant="outline"
              render={<Link href={`/jobs/${job.id}`} />}
              className="bg-card p-4 shadow-none transition-colors hover:bg-muted/40"
            >
              <ItemContent>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{job.company.name}</span>
                  {job.version.employmentType ? (
                    <Badge variant="outline">{job.version.employmentType}</Badge>
                  ) : null}
                  {job.version.workplaceType ? (
                    <Badge variant="outline">{job.version.workplaceType}</Badge>
                  ) : null}
                </div>
                <ItemTitle className="text-base">{job.version.title}</ItemTitle>
                <ItemDescription>
                  {job.version.summary ??
                    'Open the role to review the full description and structured requirements.'}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Badge variant="secondary">{job.status}</Badge>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : null}
    </div>
  );
}
