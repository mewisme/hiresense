'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, BriefcaseBusiness, Building2, ExternalLink, MapPin, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { apiRequest } from '@/lib/api-client';
import type { PublicCompany, PublicJobsResponse } from './types';

function companySize(company: PublicCompany) {
  if (company.companySizeMin == null && company.companySizeMax == null) return null;
  if (company.companySizeMin != null && company.companySizeMax != null)
    return `${company.companySizeMin}–${company.companySizeMax} employees`;
  if (company.companySizeMin != null) return `${company.companySizeMin}+ employees`;
  return `Up to ${company.companySizeMax} employees`;
}

export function CompanyDetailView({
  companyId,
  initialCompany = null,
  initialJobs = null,
}: {
  companyId: string;
  initialCompany?: PublicCompany | null;
  initialJobs?: PublicJobsResponse | null;
}) {
  const [company, setCompany] = useState<PublicCompany | null>(initialCompany);
  const [jobs, setJobs] = useState<PublicJobsResponse | null>(initialJobs);
  const [loading, setLoading] = useState(!initialCompany);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCompany) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [nextCompany, nextJobs] = await Promise.all([
          apiRequest<PublicCompany>(`/api/public/companies/${companyId}`),
          apiRequest<PublicJobsResponse>(`/api/public/companies/${companyId}/jobs?limit=12`),
        ]);
        if (cancelled) return;
        setCompany(nextCompany);
        setJobs(nextJobs);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load company.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, initialCompany]);

  if (loading)
    return (
      <div className="mx-auto w-full max-w-[1200px] space-y-5 px-4 py-8 sm:px-6">
        <Skeleton className="h-52" />
        <div className="grid gap-3 md:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      </div>
    );
  if (error)
    return (
      <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6">
        <Alert variant="destructive">
          <AlertTitle>Unable to load company</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  if (!company)
    return (
      <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6">
        <Alert>
          <AlertTitle>Company not found</AlertTitle>
          <AlertDescription>This public company profile is not available.</AlertDescription>
        </Alert>
      </div>
    );

  const size = companySize(company);
  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-7 px-4 py-7 sm:px-6 md:py-9">
      <Button nativeButton={false} variant="ghost" render={<Link href="/companies" />}>
        <ArrowLeft />
        Back to companies
      </Button>
      <section className="rounded-xl border bg-card p-5 md:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted">
            <Building2 className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-muted-foreground">Company profile</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
              {company.name}
            </h1>
            <div className="mt-3 flex flex-wrap gap-2">
              {company.industries.map((industry) => (
                <Badge key={industry.id} variant="secondary">
                  {industry.name}
                </Badge>
              ))}
            </div>
          </div>
          {company.websiteUrl ? (
            <Button
              nativeButton={false}
              variant="outline"
              render={<a href={company.websiteUrl} target="_blank" rel="noreferrer" />}
            >
              Website
              <ExternalLink />
            </Button>
          ) : null}
        </div>
        <div className="mt-5 grid gap-3 border-t pt-5 text-sm sm:grid-cols-3">
          {company.headquartersAddress ? (
            <div className="flex items-start gap-2 text-muted-foreground">
              <MapPin className="mt-0.5 size-4 shrink-0" />
              <span>{company.headquartersAddress}</span>
            </div>
          ) : null}
          {size ? (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Users className="size-4" />
              <span>{size}</span>
            </div>
          ) : null}
          <div className="flex items-center gap-2 text-muted-foreground">
            <BriefcaseBusiness className="size-4" />
            <span>{company.activeJobCount} active jobs</span>
          </div>
        </div>
      </section>

      {company.description ? (
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle>About {company.name}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
              {company.description}
            </p>
          </CardContent>
        </Card>
      ) : null}

      <section>
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Current openings</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">Jobs at {company.name}</h2>
          </div>
          {jobs && jobs.pagination.total > jobs.items.length ? (
            <Button
              nativeButton={false}
              variant="ghost"
              render={<Link href={`/jobs?companyId=${encodeURIComponent(company.id)}`} />}
            >
              View all {jobs.pagination.total}
            </Button>
          ) : null}
        </div>
        {jobs?.items.length ? (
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
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                      {job.version.summary ?? 'View the full job description and requirements.'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {job.version.locations.slice(0, 1).map((location) => (
                        <Badge key={location.displayName} variant="outline">
                          {location.displayName}
                        </Badge>
                      ))}
                      {job.version.skills.slice(0, 2).map((skill) => (
                        <Badge key={skill.skillId} variant="secondary">
                          {skill.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            No active jobs are currently available.
          </div>
        )}
      </section>
    </div>
  );
}
