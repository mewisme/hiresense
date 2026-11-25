'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Building2, CircleAlert, MapPin, Search } from 'lucide-react';
import { AdvancedFilterSheet, QuickFilterSelect } from '@/components/filter/filter-primitives';
import { companiesFilterParsers, serializeCompanyQuery } from './public-list-query';
import { useFilterQueryState } from '@/hooks/use-filter-query-state';
import { Badge } from '@/components/reui/badge';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Field, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@hiresense/ui/components/input-group';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { PagePagination } from '@/components/reui/page-pagination';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { CompanyLogo } from './company-logo';
import { LocationCascader } from '@/components/location/location-cascader';
import type { JobFacets, PublicCompaniesResponse, PublicCompany } from './types';

const CLEAR_ALL_VALUES: Record<string, null> = {
  q: null,
  industryId: null,
  locationId: null,
  sizeMin: null,
  sizeMax: null,
  minActiveJobs: null,
  page: null,
};

function CompanyCard({ company }: { company: PublicCompany }) {
  const t = useTranslations('public.companies');
  const size =
    company.companySizeMin != null && company.companySizeMax != null
      ? t('employeesRange', { min: company.companySizeMin, max: company.companySizeMax })
      : company.companySizeMin != null
        ? t('employeesMin', { min: company.companySizeMin })
        : company.companySizeMax != null
          ? t('employeesMax', { max: company.companySizeMax })
          : null;
  return (
    <Item
      variant="outline"
      render={<Link href={`/companies/${company.id}`} />}
      className="min-w-0 items-start transition-colors hover:bg-muted/50"
    >
      <CompanyLogo logoUrl={company.logoUrl} name={company.name} className="size-10 shrink-0" />
      <ItemContent className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <ItemTitle className="leading-5">{company.name}</ItemTitle>
          <Badge variant="primary-light" className="shrink-0 tabular-nums">
            {t('jobsCount', { count: company.activeJobCount })}
          </Badge>
        </div>
        <ItemDescription className="line-clamp-2">
          {company.description ?? t('cardDescriptionFallback')}
        </ItemDescription>
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {company.headquartersAddress ? (
            <Badge variant="outline" className="max-w-full overflow-hidden">
              <MapPin />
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
      </ItemContent>
    </Item>
  );
}

function CompanySearchForm({
  initialQuery,
  initialLocationId,
  onSubmit,
}: {
  initialQuery: string;
  initialLocationId: string;
  onSubmit: (query: string, locationId: string) => void;
}) {
  const t = useTranslations('public.companies');
  const [query, setQuery] = useState(initialQuery);
  const [locationId, setLocationId] = useState(initialLocationId);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(query, locationId);
  }
  return (
    <form
      onSubmit={submit}
      className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_auto]"
    >
      <InputGroup>
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchAriaLabel')}
        />
      </InputGroup>
      <LocationCascader
        value={locationId}
        onChange={(selection) => setLocationId(selection.id)}
        placeholder={t('locationPlaceholder')}
        ariaLabel={t('locationAriaLabel')}
      />
      <Button type="submit">
        <Search />
        {t('search')}
      </Button>
    </form>
  );
}

function CompanySizeFilterEditor({
  sizeMin,
  sizeMax,
  minActiveJobs,
  activeCount,
  onApply,
}: {
  sizeMin: string;
  sizeMax: string;
  minActiveJobs: string;
  activeCount: number;
  onApply: (changes: {
    sizeMin: string | null;
    sizeMax: string | null;
    minActiveJobs: string | null;
  }) => void;
}) {
  const t = useTranslations('public.companies');
  const [sizeForm, setSizeForm] = useState({ sizeMin, sizeMax, minActiveJobs });
  return (
    <AdvancedFilterSheet
      triggerLabel={t('filters')}
      activeCount={activeCount}
      title={t('filters')}
      description={t('description')}
      applyLabel={t('applyFilters')}
      resetLabel={t('clearFilters')}
      onApply={() => {
        onApply({
          sizeMin: sizeForm.sizeMin.trim() === '' ? null : sizeForm.sizeMin.trim(),
          sizeMax: sizeForm.sizeMax.trim() === '' ? null : sizeForm.sizeMax.trim(),
          minActiveJobs:
            sizeForm.minActiveJobs.trim() === '' ? null : sizeForm.minActiveJobs.trim(),
        });
      }}
      onReset={() => {
        setSizeForm({ sizeMin: '', sizeMax: '', minActiveJobs: '' });
        onApply({ sizeMin: null, sizeMax: null, minActiveJobs: null });
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="company-size-min">{t('sizeMin')}</FieldLabel>
          <Input
            id="company-size-min"
            type="number"
            min={0}
            max={100000}
            value={sizeForm.sizeMin}
            onChange={(event) => setSizeForm((s) => ({ ...s, sizeMin: event.target.value }))}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="company-size-max">{t('sizeMax')}</FieldLabel>
          <Input
            id="company-size-max"
            type="number"
            min={0}
            max={100000}
            value={sizeForm.sizeMax}
            onChange={(event) => setSizeForm((s) => ({ ...s, sizeMax: event.target.value }))}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="company-min-jobs">{t('minActiveJobs')}</FieldLabel>
          <Input
            id="company-min-jobs"
            type="number"
            min={0}
            max={1000}
            value={sizeForm.minActiveJobs}
            onChange={(event) => setSizeForm((s) => ({ ...s, minActiveJobs: event.target.value }))}
          />
        </Field>
      </FieldGroup>
    </AdvancedFilterSheet>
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
  const t = useTranslations('public.companies');
  const tCommon = useTranslations('common');
  const [reloadToken, setReloadToken] = useState(0);
  const format = useAppFormatters();
  const [queryValues, setQueryValues] = useFilterQueryState(companiesFilterParsers);
  const queryString = useMemo(() => serializeCompanyQuery(queryValues), [queryValues]);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    result: PublicCompaniesResponse | null;
    error: string | null;
  } | null>(null);
  const usesServerResult = queryString === initialQueryString && initialResult !== null;
  const activeSnapshot = snapshot?.key === queryString ? snapshot : null;
  const result = usesServerResult ? initialResult : (activeSnapshot?.result ?? null);
  const loading = usesServerResult ? false : activeSnapshot === null;
  const error = usesServerResult ? null : (activeSnapshot?.error ?? null);
  const [fetchedFacets, setFetchedFacets] = useState<JobFacets | null>(null);
  const facets = initialFacets ?? fetchedFacets;
  const industryId = queryValues.industryId?.[0] ?? '';
  const page = Math.max(1, queryValues.page ?? 1);
  const sizeCount =
    (queryValues.sizeMin ? 1 : 0) +
    (queryValues.sizeMax ? 1 : 0) +
    (queryValues.minActiveJobs ? 1 : 0);
  useEffect(() => {
    if (initialFacets) return;
    let cancelled = false;
    async function loadFacets() {
      try {
        const next = await apiRequest<JobFacets>('/api/discovery/job-facets');
        if (!cancelled) setFetchedFacets(next);
      } catch {}
    }
    void loadFacets();
    return () => {
      cancelled = true;
    };
  }, [initialFacets]);

  useEffect(() => {
    if (initialResult && queryString === initialQueryString) return;
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams(queryString);
        params.set('limit', '20');
        const nextResult = await apiRequest<PublicCompaniesResponse>(
          `/api/public/companies?${params}`,
          {
            signal: controller.signal,
          },
        );
        if (!controller.signal.aborted) {
          setSnapshot({ key: queryString, result: nextResult, error: null });
        }
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setSnapshot({
            key: queryString,
            result: null,
            error: getUserFacingError(loadError, t('unableLoadCompanies')),
          });
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [initialQueryString, initialResult, queryString, reloadToken, t]);

  function updateParams(changes: Record<string, string | string[] | null>, resetPage = true) {
    const next: Record<string, string | string[] | number | null> = {};
    for (const [key, value] of Object.entries(changes)) {
      if (Array.isArray(value)) {
        const cleaned = value.map((item) => item.trim()).filter(Boolean);
        next[key] = cleaned.length > 0 ? cleaned : null;
        continue;
      }
      next[key] = value?.trim() ? value.trim() : null;
    }
    if (resetPage) next.page = null;
    void setQueryValues(next);
  }

  function retry() {
    setSnapshot(null);
    setReloadToken((value) => value + 1);
  }

  function pageHref(nextPage: number) {
    const params = new URLSearchParams(queryString);
    if (nextPage <= 1) params.delete('page');
    else params.set('page', String(nextPage));
    return params.size ? `/companies?${params}` : '/companies';
  }

  return (
    <div className="layout-container flex flex-col gap-4 px-4 py-6 sm:px-6 md:py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          <h1 className="text-display text-2xl sm:text-3xl">{t('title')}</h1>
        </div>
        {result ? (
          <Badge variant="outline" className="tabular-nums">
            {t('companiesWithJobs', { count: format.number(result.pagination.total) })}
          </Badge>
        ) : null}
      </div>
      <CompanySearchForm
        key={`${queryValues.q ?? ''}|${queryValues.locationId ?? ''}`}
        initialQuery={queryValues.q ?? ''}
        initialLocationId={queryValues.locationId ?? ''}
        onSubmit={(query, locationId) => updateParams({ q: query, locationId })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <QuickFilterSelect
          label={t('industry')}
          value={industryId}
          onChange={(value) => updateParams({ industryId: value || null })}
          options={
            facets?.industries.map((item) => ({
              value: item.id,
              label: item.name,
              count: item.count,
            })) ?? []
          }
          allLabel={t('allIndustries')}
          ariaLabel={t('industryAriaLabel')}
          size="sm"
        />
        <CompanySizeFilterEditor
          key={`${queryValues.sizeMin ?? ''}|${queryValues.sizeMax ?? ''}|${queryValues.minActiveJobs ?? ''}`}
          sizeMin={queryValues.sizeMin ?? ''}
          sizeMax={queryValues.sizeMax ?? ''}
          minActiveJobs={queryValues.minActiveJobs ?? ''}
          activeCount={sizeCount}
          onApply={(changes) => updateParams(changes)}
        />
      </div>
      {sizeCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => updateParams({ sizeMin: null, sizeMax: null, minActiveJobs: null })}
          >
            {t('clearFilters')}
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{t('unableLoadCompanies')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <div className="col-start-2 mt-2">
            <Button variant="outline" size="sm" onClick={retry}>
              {tCommon('retry')}
            </Button>
          </div>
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
        <PageEmptyState
          icon={<Building2 />}
          title={t('noCompaniesFound')}
          description={t('noCompaniesDescription')}
        >
          {sizeCount > 0 || queryValues.q || queryValues.locationId || industryId ? (
            <Button
              variant="outline"
              onClick={() => {
                void setQueryValues(CLEAR_ALL_VALUES);
              }}
            >
              {t('clearFilters')}
            </Button>
          ) : null}
        </PageEmptyState>
      ) : null}
      {!loading && !error && result?.items.length ? (
        <ItemGroup className="grid gap-3 md:grid-cols-2">
          {result.items.map((company) => (
            <CompanyCard key={company.id} company={company} />
          ))}
        </ItemGroup>
      ) : null}
      {result && result.pagination.totalPages > 1 ? (
        <PagePagination
          page={page}
          totalPages={result.pagination.totalPages}
          pageHref={pageHref}
          disabled={loading}
          className="pt-3"
        />
      ) : null}
    </div>
  );
}
