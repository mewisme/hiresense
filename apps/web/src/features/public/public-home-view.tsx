'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowRight, MapPin } from 'lucide-react';
import { CategoryFilter } from '@/components/reui/category-filter';
import { Badge } from '@/components/reui/badge';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@hiresense/ui/components/card';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { CompanyLogo } from './company-logo';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { PublicJobSearchForm } from './public-job-search-form';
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
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const t = useTranslations('public.home');
  const router = useRouter();
  const [fetched, setFetched] = useState<{
    jobs: PublicJobsResponse;
    facets: JobFacets;
    companies: PublicCompaniesResponse;
  } | null>(null);
  const jobs = initialJobs ?? fetched?.jobs ?? null;
  const facets = initialFacets ?? fetched?.facets ?? null;
  const companies = initialCompanies ?? fetched?.companies ?? null;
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
        setFetched({ jobs: nextJobs, facets: nextFacets, companies: nextCompanies });
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('discoveryUnavailable')));
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialCompanies, initialFacets, initialJobs, t]);

  function search(query: string, locationId: string) {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (locationId) params.set('locationId', locationId);
    router.push(params.size ? `/jobs?${params}` : '/jobs');
  }

  return (
    <div>
      <section className="border-b border-border bg-background">
        <div className="layout-container px-4 py-12 sm:px-6 md:py-16">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="primary-light">{t('badge')}</Badge>
              {jobs ? (
                <span className="text-xs text-muted-foreground font-mono">
                  {t('currentRoles', { count: format.number(jobs.pagination.total) })}
                </span>
              ) : null}
            </div>
            <h1 className="text-display mt-4 text-4xl sm:text-6xl">{t('heroTitle')}</h1>
            <p className="mt-4 max-w-2xl text-lg leading-relaxed text-muted-foreground">
              {t('heroDescription')}
            </p>
          </div>
          <div className="mt-8 min-w-0">
            <PublicJobSearchForm onSubmit={search} />
          </div>
          {facets?.industries.length ? (
            <CategoryFilter
              options={[
                { value: '', label: t('topIndustries') },
                ...facets.industries.slice(0, 7).map((item) => ({
                  value: item.id,
                  label: item.name,
                  count: item.count,
                })),
              ]}
              value=""
              onChange={(v) =>
                router.push(v ? `/jobs?industryId=${encodeURIComponent(v)}` : '/jobs')
              }
              ariaLabel={t('topIndustries')}
              size="sm"
              orientation="horizontal"
            />
          ) : null}
        </div>
      </section>

      <div className="layout-container flex flex-col gap-10 px-4 py-8 sm:px-6 md:py-10">
        {error ? <PageEmptyState title={t('discoveryUnavailable')} description={error} /> : null}

        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div>
            <div className="mb-3 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs text-muted-foreground">{t('freshOpportunities')}</p>
                <h2 className="text-display mt-1 text-2xl">{t('latestJobs')}</h2>
              </div>
              <Button nativeButton={false} size="sm" variant="ghost" render={<Link href="/jobs" />}>
                {t('viewAll')}
                <ArrowRight />
              </Button>
            </div>
            {!jobs && !error ? (
              <div className="flex flex-col gap-2">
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
                    <CompanyLogo
                      logoUrl={job.company.logoUrl}
                      name={job.company.name}
                      className="size-10 shrink-0"
                    />
                    <ItemContent className="min-w-0">
                      <ItemTitle className="text-sm sm:text-base">{job.version.title}</ItemTitle>
                      <ItemDescription className="line-clamp-1">{job.company.name}</ItemDescription>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {job.version.locations.slice(0, 1).map((location) => (
                          <Badge key={location.displayName} variant="outline">
                            {location.displayName}
                          </Badge>
                        ))}
                        {job.version.employmentType ? (
                          <Badge variant="outline">
                            {labels.employmentType(job.version.employmentType)}
                          </Badge>
                        ) : null}
                        {job.version.skills.slice(0, 2).map((skill) => (
                          <Badge key={skill.skillId} variant="outline">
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

          <Card className="min-w-0 lg:sticky lg:top-20">
            <CardHeader>
              <CardTitle className="text-base">{t('exploreMarket')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">{t('topIndustries')}</p>
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
                  {facets
                    ? facets.industries.slice(0, 7).map((item) => (
                        <Link
                          key={item.id}
                          href={`/jobs?industryId=${encodeURIComponent(item.id)}`}
                          title={item.name}
                          className="flex min-w-0 items-center justify-between gap-3 text-sm transition-colors hover:text-primary"
                        >
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <Badge variant="outline" className="shrink-0 tabular-nums">
                            {item.count}
                          </Badge>
                        </Link>
                      ))
                    : Array.from({ length: 5 }, (_, index) => (
                        <Skeleton key={index} className="h-6" />
                      ))}
                </div>
              </div>
              <Separator />
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">{t('popularLocations')}</p>
                <div className="flex flex-wrap gap-2">
                  {facets?.locations.slice(0, 8).map((item) => (
                    <Button
                      key={item.id}
                      nativeButton={false}
                      size="xs"
                      variant="outline"
                      render={<Link href={`/jobs?locationId=${encodeURIComponent(item.id)}`} />}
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
              <p className="text-xs text-muted-foreground">{t('activeOrganizations')}</p>
              <h2 className="text-display mt-1 text-2xl">{t('companiesHiringNow')}</h2>
            </div>
            <Button
              nativeButton={false}
              size="sm"
              variant="ghost"
              render={<Link href="/companies" />}
            >
              {t('viewCompanies')}
              <ArrowRight />
            </Button>
          </div>
          <ItemGroup className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {companies
              ? companies.items.map((company) => (
                  <Item
                    key={company.id}
                    variant="outline"
                    render={<Link href={`/companies/${company.id}`} />}
                    className="min-w-0 items-start"
                  >
                    <CompanyLogo
                      logoUrl={company.logoUrl}
                      name={company.name}
                      className="size-9 shrink-0"
                    />
                    <ItemContent className="min-w-0">
                      <ItemTitle className="line-clamp-1">{company.name}</ItemTitle>
                      <ItemDescription className="line-clamp-2">
                        {company.description ??
                          company.headquartersAddress ??
                          t('companyOpeningsFallback')}
                      </ItemDescription>
                      <Badge className="mt-2" variant="primary-light">
                        {t('activeJobCount', { count: company.activeJobCount })}
                      </Badge>
                    </ItemContent>
                  </Item>
                ))
              : Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-32" />)}
          </ItemGroup>
        </section>
      </div>
    </div>
  );
}
