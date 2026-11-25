'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, BriefcaseBusiness, ExternalLink, MapPin, Users } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent } from '@hiresense/ui/components/card';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { sanitizeExternalUrl } from '@/lib/safe-url';
import { CompanyLogo } from './company-logo';
import type { PublicCompany, PublicJobsResponse } from './types';

export function CompanyDetailView({
  companyId,
  initialCompany = null,
  initialJobs = null,
}: {
  companyId: string;
  initialCompany?: PublicCompany | null;
  initialJobs?: PublicJobsResponse | null;
}) {
  const t = useTranslations('public.companyDetail');
  const tCommon = useTranslations('common');
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<{
    companyId: string;
    company: PublicCompany | null;
    jobs: PublicJobsResponse | null;
    error: string | null;
  } | null>(null);
  const activeFetch = fetched?.companyId === companyId ? fetched : null;
  const company = initialCompany ?? activeFetch?.company ?? null;
  const jobs = initialCompany ? initialJobs : (activeFetch?.jobs ?? null);
  const loading = !initialCompany && activeFetch === null;
  const error = initialCompany ? null : (activeFetch?.error ?? null);

  function companySize(companyItem: PublicCompany) {
    if (companyItem.companySizeMin == null && companyItem.companySizeMax == null) return null;
    if (companyItem.companySizeMin != null && companyItem.companySizeMax != null)
      return t('employeesRange', {
        min: companyItem.companySizeMin,
        max: companyItem.companySizeMax,
      });
    if (companyItem.companySizeMin != null)
      return t('employeesMin', { min: companyItem.companySizeMin });
    return t('employeesMax', { max: companyItem.companySizeMax ?? 0 });
  }

  useEffect(() => {
    if (initialCompany) return;
    let cancelled = false;
    async function load() {
      try {
        const [nextCompany, nextJobs] = await Promise.all([
          apiRequest<PublicCompany>(`/api/public/companies/${companyId}`),
          apiRequest<PublicJobsResponse>(`/api/public/companies/${companyId}/jobs?limit=12`),
        ]);
        if (!cancelled)
          setFetched({ companyId, company: nextCompany, jobs: nextJobs, error: null });
      } catch (loadError) {
        if (!cancelled)
          setFetched({
            companyId,
            company: null,
            jobs: null,
            error: getUserFacingError(loadError, t('unableLoadCompany')),
          });
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt, companyId, initialCompany, t]);

  if (loading)
    return (
      <div className="layout-container flex flex-col gap-8 px-4 py-8 sm:px-6">
        <Skeleton className="h-24 sm:h-28" />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex flex-col gap-3">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
          <Skeleton className="h-40" />
        </div>
      </div>
    );
  if (error)
    return (
      <div className="layout-container px-4 py-8 sm:px-6">
        <PageEmptyState title={t('unableLoadCompany')} description={error}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFetched(null);
              setAttempt((value) => value + 1);
            }}
          >
            {tCommon('retry')}
          </Button>
        </PageEmptyState>
      </div>
    );
  if (!company)
    return (
      <div className="layout-container px-4 py-8 sm:px-6">
        <PageEmptyState title={t('companyNotFound')} description={t('companyNotFoundDesc')} />
      </div>
    );

  const size = companySize(company);
  const websiteHref = sanitizeExternalUrl(company.websiteUrl);
  return (
    <div className="layout-container flex flex-col px-4 py-6 sm:px-6 md:py-8">
      <Button
        nativeButton={false}
        variant="ghost"
        size="sm"
        className="-ml-2 text-muted-foreground"
        render={<Link href="/companies" />}
      >
        <ArrowLeft />
        {t('backToCompanies')}
      </Button>

      <header className="mt-4 flex flex-col gap-5 border-b pb-8 sm:flex-row sm:items-start">
        <CompanyLogo logoUrl={company.logoUrl} name={company.name} className="size-20 sm:size-24" />
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground">{t('profile')}</p>
            <h1 className="text-display text-3xl sm:text-5xl">{company.name}</h1>
          </div>
          {company.industries.length ? (
            <div className="flex flex-wrap gap-2">
              {company.industries.slice(0, 3).map((industry) => (
                <Badge key={industry.id} variant="outline" className="h-auto max-w-full">
                  <span className="truncate">{industry.name}</span>
                </Badge>
              ))}
              {company.industries.length > 3 ? (
                <Badge
                  variant="outline"
                  title={company.industries
                    .slice(3)
                    .map((industry) => industry.name)
                    .join(', ')}
                >
                  +{company.industries.length - 3}
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
        {websiteHref ? (
          <Button
            nativeButton={false}
            variant="outline"
            className="self-start sm:self-center"
            render={<a href={websiteHref} target="_blank" rel="noreferrer noopener" />}
          >
            {t('website')}
            <ExternalLink />
          </Button>
        ) : null}
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-10">
          {company.description ? (
            <section className="flex flex-col gap-3">
              <h2 className="text-display text-2xl">{t('about', { name: company.name })}</h2>
              <p className="whitespace-pre-wrap break-words text-base leading-7 text-muted-foreground">
                {company.description}
              </p>
            </section>
          ) : null}

          <section className="flex flex-col gap-4">
            <div className="flex items-end justify-between gap-4">
              <div className="flex flex-col gap-1">
                <p className="text-sm text-muted-foreground">{t('currentOpenings')}</p>
                <h2 className="text-display text-2xl">
                  {t('jobsAtCompany', { name: company.name })}
                </h2>
              </div>
              {jobs && jobs.pagination.total > jobs.items.length ? (
                <Button
                  nativeButton={false}
                  variant="ghost"
                  render={<Link href={`/jobs?companyId=${encodeURIComponent(company.id)}`} />}
                >
                  {t('viewAllCount', { count: jobs.pagination.total })}
                </Button>
              ) : null}
            </div>
            {jobs?.items.length ? (
              <ItemGroup className="gap-3">
                {jobs.items.map((job) => (
                  <Item
                    key={job.id}
                    variant="outline"
                    render={<Link href={`/jobs/${job.id}`} />}
                    className="min-w-0 transition-colors hover:bg-muted/50"
                  >
                    <ItemContent className="min-w-0">
                      <ItemTitle className="line-clamp-1">{job.version.title}</ItemTitle>
                      <ItemDescription className="line-clamp-2">
                        {job.version.summary ?? t('jobCardFallback')}
                      </ItemDescription>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {job.version.locations.slice(0, 1).map((location) => (
                          <Badge key={location.displayName} variant="outline">
                            <MapPin />
                            {location.displayName}
                          </Badge>
                        ))}
                        {job.version.skills.slice(0, 3).map((skill) => (
                          <Badge key={skill.skillId} variant="outline">
                            {skill.name}
                          </Badge>
                        ))}
                      </div>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            ) : (
              <PageEmptyState
                title={t('noActiveJobs')}
                description={t('noActiveJobsDesc')}
                icon={<BriefcaseBusiness />}
                className="min-h-48"
              />
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <Card>
            <CardContent>
              <dl className="flex flex-col gap-4 text-sm">
                <div className="flex items-start gap-3">
                  <BriefcaseBusiness className="mt-0.5 size-4 shrink-0 text-primary" />
                  <dd className="font-medium tabular-nums">
                    {t('activeJobCount', { count: company.activeJobCount })}
                  </dd>
                </div>
                {company.headquartersAddress ? (
                  <div className="flex items-start gap-3">
                    <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <dd className="min-w-0 break-words text-muted-foreground">
                      {company.headquartersAddress}
                    </dd>
                  </div>
                ) : null}
                {size ? (
                  <div className="flex items-start gap-3">
                    <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <dd className="text-muted-foreground">{size}</dd>
                  </div>
                ) : null}
              </dl>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
