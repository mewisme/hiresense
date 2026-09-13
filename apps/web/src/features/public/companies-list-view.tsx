'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Building2, MapPin, Search } from 'lucide-react';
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
import { Input } from '@hiresense/ui/components/input';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@hiresense/ui/components/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { apiRequest } from '@/lib/api-client';
import type { JobFacets, PublicCompaniesResponse, PublicCompany } from './types';

function CompanyCard({ company }: { company: PublicCompany }) {
  const size =
    company.companySizeMin != null || company.companySizeMax != null
      ? `${company.companySizeMin ?? '?'}–${company.companySizeMax ?? '?'} employees`
      : null;
  return (
    <Link
      href={`/companies/${company.id}`}
      className="min-w-0 overflow-hidden rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Building2 className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-medium leading-5">{company.name}</h2>
            <Badge variant="secondary" className="shrink-0">
              {company.activeJobCount} jobs
            </Badge>
          </div>
          <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
            {company.description ?? 'View the company profile and current openings.'}
          </p>
          <div className="mt-3 flex min-w-0 flex-wrap gap-1.5">
            {company.headquartersAddress ? (
              <Badge variant="outline" className="max-w-full overflow-hidden">
                <MapPin className="size-3 shrink-0" />
                <span className="truncate">{company.headquartersAddress}</span>
              </Badge>
            ) : null}
            {size ? <Badge variant="outline">{size}</Badge> : null}
            {company.industries.slice(0, 2).map((industry) => (
              <Badge key={industry.id} variant="outline" className="max-w-full">
                <span className="truncate">{industry.name}</span>
              </Badge>
            ))}
          </div>
        </div>
      </div>
    </Link>
  );
}

function CompanySearchForm({
  initialQuery,
  initialLocation,
  onSubmit,
}: {
  initialQuery: string;
  initialLocation: string;
  onSubmit: (query: string, location: string) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [location, setLocation] = useState(initialLocation);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(query, location);
  }
  return (
    <form
      onSubmit={submit}
      className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_auto]"
    >
      <div className="relative">
        <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input
          className="h-9 pl-8"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search companies"
          aria-label="Search companies"
        />
      </div>
      <div className="relative">
        <MapPin className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input
          className="h-9 pl-8"
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          placeholder="Headquarters"
          aria-label="Company location"
        />
      </div>
      <Button type="submit">
        <Search />
        Search
      </Button>
    </form>
  );
}

export function CompaniesListView({
  initialResult = null,
  initialFacets = null,
  initialQueryString = '',
}: {
  initialResult?: PublicCompaniesResponse | null;
  initialFacets?: JobFacets | null;
  initialQueryString?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const [result, setResult] = useState<PublicCompaniesResponse | null>(initialResult);
  const [facets, setFacets] = useState<JobFacets | null>(initialFacets);
  const [loading, setLoading] = useState(!initialResult);
  const [error, setError] = useState<string | null>(null);
  const industryId = searchParams.get('industryId') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

  useEffect(() => {
    if (initialFacets) return;
    let cancelled = false;
    async function loadFacets() {
      try {
        const next = await apiRequest<JobFacets>('/api/discovery/job-facets');
        if (!cancelled) setFacets(next);
      } catch {}
    }
    void loadFacets();
    return () => {
      cancelled = true;
    };
  }, [initialFacets]);

  useEffect(() => {
    if (initialResult && queryString === initialQueryString) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams(queryString);
        params.set('limit', '20');
        const next = await apiRequest<PublicCompaniesResponse>(`/api/public/companies?${params}`);
        if (!cancelled) setResult(next);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load companies.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialQueryString, initialResult, queryString]);

  function updateParams(changes: Record<string, string | null>, resetPage = true) {
    const params = new URLSearchParams(queryString);
    for (const [key, value] of Object.entries(changes)) {
      if (value?.trim()) params.set(key, value.trim());
      else params.delete(key);
    }
    if (resetPage) params.delete('page');
    router.push(params.size ? `/companies?${params}` : '/companies');
  }

  function pageHref(nextPage: number) {
    const params = new URLSearchParams(queryString);
    if (nextPage <= 1) params.delete('page');
    else params.set('page', String(nextPage));
    return params.size ? `/companies?${params}` : '/companies';
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-7 sm:px-6 md:py-9">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Company discovery</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
          Companies hiring now
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Explore public company profiles and their active HireSense jobs without signing in.
        </p>
      </div>
      <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_320px]">
        <CompanySearchForm
          key={`${searchParams.get('q') ?? ''}|${searchParams.get('location') ?? ''}`}
          initialQuery={searchParams.get('q') ?? ''}
          initialLocation={searchParams.get('location') ?? ''}
          onSubmit={(query, location) => updateParams({ q: query, location })}
        />
        <Select
          value={industryId || '__all__'}
          onValueChange={(value) =>
            updateParams({ industryId: value === '__all__' ? null : value })
          }
        >
          <SelectTrigger className="w-full" aria-label="Company industry">
            <SelectValue>
              {(value) =>
                value === '__all__'
                  ? 'All industries'
                  : (facets?.industries.find((item) => item.id === value)?.name ?? 'Industry')
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All industries</SelectItem>
            {facets?.industries.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name} ({item.count})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between border-b pb-3">
        <p className="text-sm text-muted-foreground">
          {result ? (
            <>
              <span className="font-medium text-foreground">
                {result.pagination.total.toLocaleString()}
              </span>{' '}
              companies with active jobs
            </>
          ) : (
            'Loading companies…'
          )}
        </p>
        {searchParams.size > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => router.push('/companies')}>
            Clear filters
          </Button>
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load companies</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : null}
      {!loading && !error && result?.items.length === 0 ? (
        <Empty className="min-h-64 border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Building2 />
            </EmptyMedia>
            <EmptyTitle>No companies found</EmptyTitle>
            <EmptyDescription>Try a broader search or remove the industry filter.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && result?.items.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {result.items.map((company) => (
            <CompanyCard key={company.id} company={company} />
          ))}
        </div>
      ) : null}
      {result && result.pagination.totalPages > 1 ? (
        <Pagination className="pt-3">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                href={pageHref(Math.max(1, page - 1))}
                aria-disabled={page <= 1}
                className={page <= 1 ? 'pointer-events-none opacity-50' : undefined}
              />
            </PaginationItem>
            {Array.from({ length: Math.min(5, result.pagination.totalPages) }, (_, index) => {
              const start = Math.max(1, Math.min(page - 2, result.pagination.totalPages - 4));
              const pageNo = start + index;
              return (
                <PaginationItem key={pageNo}>
                  <PaginationLink href={pageHref(pageNo)} isActive={pageNo === page}>
                    {pageNo}
                  </PaginationLink>
                </PaginationItem>
              );
            })}
            <PaginationItem>
              <PaginationNext
                href={pageHref(Math.min(result.pagination.totalPages, page + 1))}
                aria-disabled={page >= result.pagination.totalPages}
                className={
                  page >= result.pagination.totalPages
                    ? 'pointer-events-none opacity-50'
                    : undefined
                }
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : null}
    </div>
  );
}
