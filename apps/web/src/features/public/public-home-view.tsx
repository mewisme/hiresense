'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BriefcaseBusiness, Building2, MapPin } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@hiresense/ui/components/card';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { apiRequest } from '@/lib/api-client';
import { PublicJobSearchForm } from './public-job-search-form';
import type { JobFacets, PublicCompaniesResponse, PublicJobsResponse } from './types';

function humanize(value: string) {
  return value.replaceAll('_', ' ').toLowerCase();
}

export function PublicHomeView({
  initialJobs = null,
  initialFacets = null,
  initialCompanies = null,
}: {
  initialJobs?: PublicJobsResponse | null;
  initialFacets?: JobFacets | null;
  initialCompanies?: PublicCompaniesResponse | null;
}) {
  const router = useRouter();
  const [jobs, setJobs] = useState<PublicJobsResponse | null>(initialJobs);
  const [facets, setFacets] = useState<JobFacets | null>(initialFacets);
  const [companies, setCompanies] = useState<PublicCompaniesResponse | null>(initialCompanies);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialJobs && initialFacets && initialCompanies) return;
    let cancelled = false;
    async function load() {
      try {
        const [nextJobs, nextFacets, nextCompanies] = await Promise.all([
          apiRequest<PublicJobsResponse>('/api/jobs?limit=8'),
          apiRequest<JobFacets>('/api/discovery/job-facets'),
          apiRequest<PublicCompaniesResponse>('/api/public/companies?limit=6'),
        ]);
        if (cancelled) return;
        setJobs(nextJobs);
        setFacets(nextFacets);
        setCompanies(nextCompanies);
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load public discovery data.',
          );
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialCompanies, initialFacets, initialJobs]);

  function search(query: string, location: string) {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (location.trim()) params.set('location', location.trim());
    router.push(params.size ? `/jobs?${params}` : '/jobs');
  }

  return (
    <div>
      <section className="border-b bg-gradient-to-b from-primary/10 via-background to-background">
        <div className="mx-auto w-full max-w-[1200px] px-4 py-10 sm:px-6 md:py-12">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">Open job discovery</Badge>
              {jobs ? (
                <span className="text-xs text-muted-foreground">
                  {jobs.pagination.total.toLocaleString()} current roles
                </span>
              ) : null}
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              Find a job first. Decide with better evidence.
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
              Search current roles without an account. Sign in when you want to save, apply, or
              compare jobs with explainable CV matching.
            </p>
          </div>
          <div className="mt-6 rounded-xl border bg-card p-3 shadow-sm">
            <PublicJobSearchForm onSubmit={search} />
          </div>
          {facets?.industries.length ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>Popular:</span>
              {facets.industries.slice(0, 6).map((item) => (
                <Link
                  key={item.id}
                  href={`/jobs?industryId=${encodeURIComponent(item.id)}`}
                  className="rounded-md border bg-background/80 px-2.5 py-1.5 text-foreground transition-colors hover:bg-muted"
                >
                  {item.name}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <div className="mx-auto w-full max-w-[1200px] space-y-10 px-4 py-8 sm:px-6 md:py-10">
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Discovery data unavailable</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div>
            <div className="mb-3 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Fresh opportunities
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight">Latest jobs</h2>
              </div>
              <Button nativeButton={false} size="sm" variant="ghost" render={<Link href="/jobs" />}>
                View all
                <ArrowRight />
              </Button>
            </div>
            {!jobs && !error ? (
              <div className="space-y-2">
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
              </div>
            ) : null}
            {jobs ? (
              <ItemGroup className="gap-2">
                {jobs.items.map((job) => (
                  <Item
                    key={job.id}
                    size="sm"
                    variant="outline"
                    render={<Link href={`/jobs/${job.id}`} />}
                    className="items-start bg-card px-3.5 py-3.5"
                  >
                    <ItemMedia variant="icon" className="size-10 rounded-lg bg-muted">
                      <BriefcaseBusiness />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="text-sm sm:text-base">{job.version.title}</ItemTitle>
                      <ItemDescription className="line-clamp-1">{job.company.name}</ItemDescription>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {job.version.locations.slice(0, 1).map((location) => (
                          <Badge key={location.displayName} variant="outline">
                            {location.displayName}
                          </Badge>
                        ))}
                        {job.version.employmentType ? (
                          <Badge variant="outline">{humanize(job.version.employmentType)}</Badge>
                        ) : null}
                        {job.version.skills.slice(0, 2).map((skill) => (
                          <Badge key={skill.skillId} variant="secondary">
                            {skill.name}
                          </Badge>
                        ))}
                      </div>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            ) : null}
          </div>

          <Card className="shadow-none lg:sticky lg:top-20">
            <CardHeader>
              <CardTitle className="text-base">Explore the market</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Top industries
                </p>
                <div className="grid gap-1.5">
                  {facets
                    ? facets.industries.slice(0, 7).map((item) => (
                        <Link
                          key={item.id}
                          href={`/jobs?industryId=${encodeURIComponent(item.id)}`}
                          className="flex items-center justify-between rounded-md px-2.5 py-2 text-sm transition-colors hover:bg-muted"
                        >
                          <span className="truncate">{item.name}</span>
                          <Badge variant="secondary">{item.count}</Badge>
                        </Link>
                      ))
                    : Array.from({ length: 5 }, (_, index) => (
                        <Skeleton key={index} className="h-9" />
                      ))}
                </div>
              </div>
              <div className="border-t pt-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Popular locations
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {facets?.locations.slice(0, 8).map((item) => (
                    <Button
                      key={`${item.name}-${item.countryCode ?? ''}`}
                      nativeButton={false}
                      size="xs"
                      variant="outline"
                      render={<Link href={`/jobs?location=${encodeURIComponent(item.name)}`} />}
                    >
                      <MapPin />
                      {item.name}
                    </Button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </section>

        <section>
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Organizations with active roles
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">Companies hiring now</h2>
            </div>
            <Button
              nativeButton={false}
              size="sm"
              variant="ghost"
              render={<Link href="/companies" />}
            >
              View companies
              <ArrowRight />
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {companies
              ? companies.items.map((company) => (
                  <Link
                    key={company.id}
                    href={`/companies/${company.id}`}
                    className="rounded-lg border bg-card p-4 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <Building2 className="size-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="line-clamp-1 font-medium">{company.name}</h3>
                        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                          {company.description ??
                            company.headquartersAddress ??
                            'Company profile and current openings.'}
                        </p>
                        <Badge className="mt-3" variant="secondary">
                          {company.activeJobCount} active jobs
                        </Badge>
                      </div>
                    </div>
                  </Link>
                ))
              : Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-32" />)}
          </div>
        </section>
      </div>
    </div>
  );
}
