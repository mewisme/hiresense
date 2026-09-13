'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BriefcaseBusiness, Building2, MapPin, Search, Sparkles } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { apiRequest } from '@/lib/api-client';
import type { JobFacets, PublicCompaniesResponse, PublicJobsResponse } from './types';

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
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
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

  function search(event: FormEvent) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (location.trim()) params.set('location', location.trim());
    router.push(params.size ? `/jobs?${params}` : '/jobs');
  }

  return (
    <div>
      <section className="border-b bg-background">
        <div className="mx-auto grid w-full max-w-[1200px] gap-8 px-4 py-12 sm:px-6 md:py-16 lg:grid-cols-[1fr_360px] lg:items-center">
          <div>
            <Badge variant="outline">Public job discovery</Badge>
            <h1 className="mt-4 max-w-3xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl lg:text-5xl">
              Find a job first. Sign in only when you need personal actions.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
              Search thousands of current roles, browse industries and companies, then use HireSense
              matching when you are ready to apply.
            </p>
            <form
              onSubmit={search}
              className="mt-7 grid gap-2 rounded-xl border bg-card p-2 shadow-none sm:grid-cols-[minmax(0,1fr)_minmax(0,0.55fr)_auto]"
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
                Search jobs
              </Button>
            </form>
            {facets?.industries.length ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Popular:</span>
                {facets.industries.slice(0, 5).map((item) => (
                  <Link
                    key={item.id}
                    href={`/jobs?industryId=${encodeURIComponent(item.id)}`}
                    className="rounded-md border bg-background px-2 py-1 transition-colors hover:bg-muted"
                  >
                    {item.name}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
          <Card className="shadow-none">
            <CardHeader>
              <div className="flex size-9 items-center justify-center rounded-lg bg-muted">
                <Sparkles className="size-4" />
              </div>
              <CardTitle>Explainable matching when you need it</CardTitle>
              <CardDescription>
                Public discovery stays open. Candidate-specific CV evidence, recommendations,
                applications, and matching stay private to your account.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button nativeButton={false} variant="outline" render={<Link href="/login" />}>
                Open candidate workspace
                <ArrowRight />
              </Button>
            </CardContent>
          </Card>
        </div>
      </section>

      <div className="mx-auto w-full max-w-[1200px] space-y-14 px-4 py-10 sm:px-6 md:py-14">
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Discovery data unavailable</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <section>
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">Fresh opportunities</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">Latest jobs</h2>
            </div>
            <Button nativeButton={false} variant="ghost" render={<Link href="/jobs" />}>
              View all
              <ArrowRight />
            </Button>
          </div>
          {!jobs && !error ? (
            <div className="grid gap-3 md:grid-cols-2">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
          ) : null}
          {jobs ? (
            <div className="grid gap-3 md:grid-cols-2">
              {jobs.items.map((job) => (
                <Link
                  key={job.id}
                  href={`/jobs/${job.id}`}
                  className="rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <BriefcaseBusiness className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="line-clamp-1 font-medium">{job.version.title}</h3>
                      <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">
                        {job.company.name}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {job.version.locations.slice(0, 1).map((item) => (
                          <Badge key={item.displayName} variant="outline">
                            {item.displayName}
                          </Badge>
                        ))}
                        {job.version.employmentType ? (
                          <Badge variant="outline">{job.version.employmentType}</Badge>
                        ) : null}
                        {job.version.workplaceType ? (
                          <Badge variant="outline">{job.version.workplaceType}</Badge>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : null}
        </section>

        <section className="grid gap-8 lg:grid-cols-2">
          <div>
            <div className="mb-4">
              <p className="text-sm font-medium text-muted-foreground">Explore the market</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">Browse by industry</h2>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {facets
                ? facets.industries.slice(0, 12).map((item) => (
                    <Link
                      key={item.id}
                      href={`/jobs?industryId=${encodeURIComponent(item.id)}`}
                      className="flex items-center justify-between rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:bg-muted/40"
                    >
                      <span className="truncate">{item.name}</span>
                      <Badge variant="secondary">{item.count}</Badge>
                    </Link>
                  ))
                : Array.from({ length: 8 }, (_, index) => (
                    <Skeleton key={index} className="h-10" />
                  ))}
            </div>
          </div>
          <div>
            <div className="mb-4">
              <p className="text-sm font-medium text-muted-foreground">Where work is happening</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">Browse by location</h2>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {facets
                ? facets.locations.slice(0, 12).map((item) => (
                    <Link
                      key={`${item.name}-${item.countryCode ?? ''}`}
                      href={`/jobs?location=${encodeURIComponent(item.name)}`}
                      className="flex items-center justify-between rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:bg-muted/40"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <MapPin className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{item.name}</span>
                      </span>
                      <Badge variant="secondary">{item.count}</Badge>
                    </Link>
                  ))
                : Array.from({ length: 8 }, (_, index) => (
                    <Skeleton key={index} className="h-10" />
                  ))}
            </div>
          </div>
        </section>

        <section>
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                Organizations with active roles
              </p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">Companies hiring now</h2>
            </div>
            <Button nativeButton={false} variant="ghost" render={<Link href="/companies" />}>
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
                    className="rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40"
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
