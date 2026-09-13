'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BriefcaseBusiness, Filter, MapPin, Search, X } from 'lucide-react';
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
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@hiresense/ui/components/sheet';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { apiRequest } from '@/lib/api-client';
import type { JobFacets, PublicJobListItem, PublicJobsResponse } from './types';

const FILTER_KEYS = [
  'industryId',
  'employmentType',
  'workplaceType',
  'skillId',
  'experienceMinMonths',
  'experienceMaxMonths',
  'salaryCurrency',
  'salaryMin',
] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const EXPERIENCE_OPTIONS = [
  { value: '0:0', label: 'No experience required' },
  { value: '1:12', label: 'Up to 1 year required' },
  { value: '13:24', label: '1–2 years required' },
  { value: '25:36', label: '2–3 years required' },
  { value: '37:48', label: '3–4 years required' },
  { value: '49:', label: '4+ years required' },
] as const;

const SALARY_OPTIONS = [
  { value: 'VND:10000000', label: '10M+ VND' },
  { value: 'VND:15000000', label: '15M+ VND' },
  { value: 'VND:20000000', label: '20M+ VND' },
  { value: 'VND:30000000', label: '30M+ VND' },
  { value: 'VND:50000000', label: '50M+ VND' },
  { value: 'USD:500', label: '500+ USD' },
  { value: 'USD:1000', label: '1,000+ USD' },
  { value: 'USD:2000', label: '2,000+ USD' },
] as const;

function salaryLabel(job: PublicJobListItem) {
  const min = job.version.salaryMin ? Number(job.version.salaryMin) : null;
  const max = job.version.salaryMax ? Number(job.version.salaryMax) : null;
  if (min == null && max == null) return null;
  const currency = job.version.salaryCurrency ?? 'VND';
  const format = (value: number) =>
    new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  if (min != null && max != null) return `${format(min)}–${format(max)} ${currency}`;
  return `${min != null ? 'From' : 'Up to'} ${format(min ?? max ?? 0)} ${currency}`;
}

function humanize(value: string) {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function JobCard({ job }: { job: PublicJobListItem }) {
  const salary = salaryLabel(job);
  return (
    <Item
      variant="outline"
      render={<Link href={`/jobs/${job.id}`} />}
      className="items-start bg-card p-4 shadow-none transition-colors hover:bg-muted/40 sm:p-5"
    >
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
        <BriefcaseBusiness className="size-4" />
      </div>
      <ItemContent className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="truncate">{job.company.name}</span>
          {salary ? <span className="font-medium text-foreground">{salary}</span> : null}
        </div>
        <ItemTitle className="mt-1 text-base">{job.version.title}</ItemTitle>
        <ItemDescription className="mt-1 line-clamp-2">
          {job.version.summary ??
            'Open the role to review the full description and structured requirements.'}
        </ItemDescription>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {job.version.locations.slice(0, 2).map((location) => (
            <Badge key={location.displayName} variant="outline">
              <MapPin className="size-3" />
              {location.displayName}
            </Badge>
          ))}
          {job.version.employmentType ? (
            <Badge variant="outline">{humanize(job.version.employmentType)}</Badge>
          ) : null}
          {job.version.workplaceType ? (
            <Badge variant="outline">{humanize(job.version.workplaceType)}</Badge>
          ) : null}
          {job.version.skills.slice(0, 3).map((skill) => (
            <Badge key={skill.skillId} variant="secondary">
              {skill.name}
            </Badge>
          ))}
        </div>
      </ItemContent>
    </Item>
  );
}

function FilterFields({
  facets,
  value,
  onChange,
}: {
  facets: JobFacets | null;
  value: Record<FilterKey, string>;
  onChange: (changes: Partial<Record<FilterKey, string | null>>) => void;
}) {
  const experienceValue =
    value.experienceMinMonths || value.experienceMaxMonths
      ? `${value.experienceMinMonths}:${value.experienceMaxMonths}`
      : '__all__';
  const salaryValue =
    value.salaryCurrency && value.salaryMin
      ? `${value.salaryCurrency}:${value.salaryMin}`
      : '__all__';
  return (
    <>
      <Select
        value={value.industryId || '__all__'}
        onValueChange={(next) => onChange({ industryId: next === '__all__' ? null : next })}
      >
        <SelectTrigger className="w-full" aria-label="Industry">
          <SelectValue>
            {(selected) =>
              selected === '__all__'
                ? 'All industries'
                : (facets?.industries.find((item) => item.id === selected)?.name ?? 'Industry')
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
      <Select
        value={value.employmentType || '__all__'}
        onValueChange={(next) => onChange({ employmentType: next === '__all__' ? null : next })}
      >
        <SelectTrigger className="w-full" aria-label="Employment type">
          <SelectValue>
            {(selected) =>
              selected === '__all__' ? 'All employment types' : humanize(String(selected))
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">All employment types</SelectItem>
          {facets?.employmentTypes.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {humanize(item.value)} ({item.count})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={value.workplaceType || '__all__'}
        onValueChange={(next) => onChange({ workplaceType: next === '__all__' ? null : next })}
      >
        <SelectTrigger className="w-full" aria-label="Workplace type">
          <SelectValue>
            {(selected) => (selected === '__all__' ? 'Any workplace' : humanize(String(selected)))}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any workplace</SelectItem>
          {facets?.workplaceTypes.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {humanize(item.value)} ({item.count})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={value.skillId || '__all__'}
        onValueChange={(next) => onChange({ skillId: next === '__all__' ? null : next })}
      >
        <SelectTrigger className="w-full" aria-label="Skill">
          <SelectValue>
            {(selected) =>
              selected === '__all__'
                ? 'Any skill'
                : (facets?.skills.find((item) => item.id === selected)?.name ?? 'Skill')
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any skill</SelectItem>
          {facets?.skills.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.name} ({item.count})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={experienceValue}
        onValueChange={(next) => {
          if (next == null) return;
          if (next === '__all__') {
            onChange({ experienceMinMonths: null, experienceMaxMonths: null });
            return;
          }
          const [min, max] = next.split(':');
          onChange({ experienceMinMonths: min || null, experienceMaxMonths: max || null });
        }}
      >
        <SelectTrigger className="w-full" aria-label="Experience">
          <SelectValue>
            {(selected) =>
              selected === '__all__'
                ? 'Any experience'
                : (EXPERIENCE_OPTIONS.find((item) => item.value === selected)?.label ??
                  'Experience')
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any experience</SelectItem>
          {EXPERIENCE_OPTIONS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={salaryValue}
        onValueChange={(next) => {
          if (next == null) return;
          if (next === '__all__') {
            onChange({ salaryCurrency: null, salaryMin: null });
            return;
          }
          const [currency, min] = next.split(':');
          onChange({ salaryCurrency: currency || null, salaryMin: min || null });
        }}
      >
        <SelectTrigger className="w-full" aria-label="Salary">
          <SelectValue>
            {(selected) =>
              selected === '__all__'
                ? 'Any salary'
                : (SALARY_OPTIONS.find((item) => item.value === selected)?.label ?? 'Salary')
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any salary</SelectItem>
          {SALARY_OPTIONS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

function SearchForm({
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
      className="grid gap-2 rounded-xl border bg-card p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.55fr)_auto]"
    >
      <div className="relative">
        <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input
          className="h-9 border-0 pl-8 shadow-none focus-visible:ring-0"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Job title, company, or keyword"
          aria-label="Search jobs"
        />
      </div>
      <div className="relative border-t pt-2 sm:border-t-0 sm:border-l sm:pt-0">
        <MapPin className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input
          className="h-9 border-0 pl-8 shadow-none focus-visible:ring-0"
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          placeholder="Location"
          aria-label="Location"
        />
      </div>
      <Button type="submit" className="h-9">
        <Search />
        Search
      </Button>
    </form>
  );
}

export function JobsListView({
  initialResult = null,
  initialFacets = null,
  initialQueryString = '',
}: {
  initialResult?: PublicJobsResponse | null;
  initialFacets?: JobFacets | null;
  initialQueryString?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const [result, setResult] = useState<PublicJobsResponse | null>(initialResult);
  const [facets, setFacets] = useState<JobFacets | null>(initialFacets);
  const [loading, setLoading] = useState(!initialResult);
  const [error, setError] = useState<string | null>(null);

  const filters = Object.fromEntries(
    FILTER_KEYS.map((key) => [key, searchParams.get(key) ?? '']),
  ) as Record<FilterKey, string>;
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);
  const sort = searchParams.get('sort') === 'oldest' ? 'oldest' : 'latest';

  useEffect(() => {
    if (initialFacets) return;
    let cancelled = false;
    async function loadFacets() {
      try {
        const nextFacets = await apiRequest<JobFacets>('/api/discovery/job-facets');
        if (!cancelled) setFacets(nextFacets);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load job filters.');
      }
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
        const nextResult = await apiRequest<PublicJobsResponse>(`/api/jobs?${params}`);
        if (cancelled) return;
        setResult(nextResult);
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
  }, [initialQueryString, initialResult, queryString]);

  function updateParams(changes: Record<string, string | null>, resetPage = true) {
    const params = new URLSearchParams(queryString);
    for (const [key, value] of Object.entries(changes)) {
      if (value?.trim()) params.set(key, value.trim());
      else params.delete(key);
    }
    if (resetPage) params.delete('page');
    router.push(params.size ? `/jobs?${params}` : '/jobs');
  }

  function pageHref(nextPage: number) {
    const params = new URLSearchParams(queryString);
    if (nextPage <= 1) params.delete('page');
    else params.set('page', String(nextPage));
    return params.size ? `/jobs?${params}` : '/jobs';
  }

  const experienceValue =
    filters.experienceMinMonths || filters.experienceMaxMonths
      ? `${filters.experienceMinMonths}:${filters.experienceMaxMonths}`
      : '';
  const salaryValue =
    filters.salaryCurrency && filters.salaryMin
      ? `${filters.salaryCurrency}:${filters.salaryMin}`
      : '';
  const selected = [
    searchParams.get('q') ? { keys: ['q'], label: `Search: ${searchParams.get('q')}` } : null,
    searchParams.get('location')
      ? { keys: ['location'], label: `Location: ${searchParams.get('location')}` }
      : null,
    filters.industryId
      ? {
          keys: ['industryId'],
          label:
            facets?.industries.find((item) => item.id === filters.industryId)?.name ?? 'Industry',
        }
      : null,
    filters.employmentType
      ? { keys: ['employmentType'], label: humanize(filters.employmentType) }
      : null,
    filters.workplaceType
      ? { keys: ['workplaceType'], label: humanize(filters.workplaceType) }
      : null,
    filters.skillId
      ? {
          keys: ['skillId'],
          label: facets?.skills.find((item) => item.id === filters.skillId)?.name ?? 'Skill',
        }
      : null,
    experienceValue
      ? {
          keys: ['experienceMinMonths', 'experienceMaxMonths'],
          label:
            EXPERIENCE_OPTIONS.find((item) => item.value === experienceValue)?.label ??
            'Experience',
        }
      : null,
    salaryValue
      ? {
          keys: ['salaryCurrency', 'salaryMin'],
          label: SALARY_OPTIONS.find((item) => item.value === salaryValue)?.label ?? 'Salary',
        }
      : null,
  ].filter((item): item is { keys: string[]; label: string } => !!item);

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-5 px-4 py-7 sm:px-6 md:py-9">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Job discovery</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
          Find your next opportunity
        </h1>
      </div>

      <SearchForm
        key={`${searchParams.get('q') ?? ''}|${searchParams.get('location') ?? ''}`}
        initialQuery={searchParams.get('q') ?? ''}
        initialLocation={searchParams.get('location') ?? ''}
        onSubmit={(nextQuery, nextLocation) =>
          updateParams({ q: nextQuery, location: nextLocation })
        }
      />

      <div className="hidden gap-2 md:grid md:grid-cols-2 lg:grid-cols-3">
        <FilterFields
          facets={facets}
          value={filters}
          onChange={(changes) => updateParams(changes)}
        />
      </div>
      <div className="flex items-center justify-between md:hidden">
        <Sheet>
          <SheetTrigger render={<Button variant="outline" />}>
            <Filter />
            Filters
            {selected.length > 0 ? <Badge variant="secondary">{selected.length}</Badge> : null}
          </SheetTrigger>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Filter jobs</SheetTitle>
              <SheetDescription>
                Filter public jobs without signing in. Changes are reflected in the URL.
              </SheetDescription>
            </SheetHeader>
            <div className="grid gap-3 px-4">
              <FilterFields
                facets={facets}
                value={filters}
                onChange={(changes) => updateParams(changes)}
              />
            </div>
          </SheetContent>
        </Sheet>
        {selected.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => router.push('/jobs')}>
            Clear all
          </Button>
        ) : null}
      </div>

      {selected.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {selected.map((item) => (
            <Button
              key={item.keys.join(':')}
              size="sm"
              variant="outline"
              onClick={() => updateParams(Object.fromEntries(item.keys.map((key) => [key, null])))}
            >
              {item.label}
              <X />
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-4 border-b pb-3">
        <p className="text-sm text-muted-foreground">
          {result ? (
            <>
              <span className="font-medium text-foreground">
                {result.pagination.total.toLocaleString()}
              </span>{' '}
              published jobs
            </>
          ) : (
            'Loading jobs…'
          )}
        </p>
        <Select
          value={sort}
          onValueChange={(value) => updateParams({ sort: value === 'latest' ? null : value })}
        >
          <SelectTrigger size="sm" className="w-36" aria-label="Sort jobs">
            <SelectValue>
              {(value) => (value === 'oldest' ? 'Oldest first' : 'Newest first')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="latest">Newest first</SelectItem>
            <SelectItem value="oldest">Oldest first</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load jobs</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : null}
      {!loading && !error && result?.items.length === 0 ? (
        <Empty className="min-h-64 border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BriefcaseBusiness />
            </EmptyMedia>
            <EmptyTitle>No jobs found</EmptyTitle>
            <EmptyDescription>
              Try removing a filter or using a broader search term.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && result?.items.length ? (
        <ItemGroup className="gap-2">
          {result.items.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </ItemGroup>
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
