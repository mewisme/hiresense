'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { BriefcaseBusiness, CircleAlert, X } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { jobFilterParsers, publicJobsApiQuery, serializeJobQuery } from './public-list-query';
import { JobPersonalizationSettings } from './job-personalization-settings';
import { JobListItem } from './job-list-item';
import { JobsFilterPanel, useRangeOptions, type FilterKey } from './jobs-filter-panel';
import { useFilterQueryState } from '@/hooks/use-filter-query-state';
import { useLocationName } from '@/hooks/use-location-name';
import { ItemGroup } from '@hiresense/ui/components/item';
import { PagePagination } from '@/components/reui/page-pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import {
  apiRequest,
  getUserFacingError,
  hasWorkspaceAccess,
  useAuthSession,
} from '@/lib/api-client';
import { PublicJobSearchForm } from './public-job-search-form';
import type {
  JobFacets,
  PersonalizedJobListItem,
  PersonalizedJobsResponse,
  PublicJobListItem,
  PublicJobsResponse,
} from './types';

type JobsResult = PublicJobsResponse | PersonalizedJobsResponse;
type SortMode = 'relevance' | 'latest' | 'oldest';

function isPersonalized(result: JobsResult): result is PersonalizedJobsResponse {
  return 'personalization' in result;
}

function isPersonalizedItem(
  job: PublicJobListItem | PersonalizedJobListItem,
): job is PersonalizedJobListItem {
  return 'personalization' in job;
}

const PENDING_CV_POLL_MS = 10_000;
const SEARCH_SIGNALS_PATH = '/api/candidates/me/jobs/search-signals';

const CLEAR_ALL_VALUES: Record<string, null> = {
  q: null,
  companyId: null,
  industryId: null,
  employmentType: null,
  workplaceType: null,
  skillId: null,
  experienceMinMonths: null,
  experienceMaxMonths: null,
  salaryCurrency: null,
  salaryMin: null,
  sort: null,
  page: null,
};

export function JobsListView({
  initialResult = null,
  initialFacets = null,
  initialQueryString = '',
}: {
  initialResult?: PublicJobsResponse | null;
  initialFacets?: JobFacets | null;
  initialQueryString?: string;
}) {
  const t = useTranslations('public.jobs');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const rangeOptions = useRangeOptions();
  const [queryValues, setQueryValues] = useFilterQueryState(jobFilterParsers);
  const queryString = useMemo(() => serializeJobQuery(queryValues), [queryValues]);
  const session = useAuthSession();
  const isCandidate = hasWorkspaceAccess(session, 'candidate');
  const identityKey = session?.user.id ?? 'anonymous';
  const requestedSort = queryValues.sort;
  // Candidates default to relevance; an explicit latest/oldest is always respected, and
  // anonymous visitors never reach the protected endpoint.
  const sortMode: SortMode =
    requestedSort === 'oldest'
      ? 'oldest'
      : requestedSort === 'latest'
        ? 'latest'
        : isCandidate
          ? 'relevance'
          : 'latest';
  const publicQuery = useMemo(() => publicJobsApiQuery(queryString), [queryString]);
  const fetchQuery = useMemo(() => {
    if (sortMode !== 'relevance') return publicQuery;
    const params = new URLSearchParams(queryString);
    params.delete('sort');
    return params.toString();
  }, [publicQuery, queryString, sortMode]);
  // Private results are keyed by identity so a slow response for one user can never
  // render for another; public results are identical for everyone.
  const fetchKey = `${sortMode === 'relevance' ? identityKey : 'public'}|${sortMode}|${fetchQuery}`;
  const [reloadToken, setReloadToken] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    result: JobsResult | null;
    error: string | null;
  } | null>(null);
  const usesServerResult =
    sortMode !== 'relevance' &&
    initialResult !== null &&
    publicQuery === publicJobsApiQuery(initialQueryString);
  const activeSnapshot = snapshot?.key === fetchKey ? snapshot : null;
  const result: JobsResult | null = usesServerResult
    ? initialResult
    : (activeSnapshot?.result ?? null);
  const loading = usesServerResult ? false : activeSnapshot === null;
  const [facetError, setFacetError] = useState<string | null>(null);
  const error = usesServerResult ? null : (activeSnapshot?.error ?? facetError);
  const personalization = result && isPersonalized(result) ? result.personalization : null;
  const pendingCvCount = personalization?.pendingCvCount ?? 0;
  const [fetchedFacets, setFetchedFacets] = useState<JobFacets | null>(null);
  const facets = initialFacets ?? fetchedFacets;

  const filters = {
    industryId: queryValues.industryId?.[0] ?? '',
    employmentType: queryValues.employmentType ?? '',
    workplaceType: queryValues.workplaceType ?? '',
    skillId: queryValues.skillId?.[0] ?? '',
    experienceMinMonths: queryValues.experienceMinMonths ?? '',
    experienceMaxMonths: queryValues.experienceMaxMonths ?? '',
    salaryCurrency: queryValues.salaryCurrency ?? '',
    salaryMin: queryValues.salaryMin ?? '',
  } as Record<FilterKey, string>;
  const page = Math.max(1, queryValues.page ?? 1);
  const advancedCount =
    (queryValues.employmentType ? 1 : 0) + ((queryValues.skillId?.[0] ?? '') ? 1 : 0);

  useEffect(() => {
    if (initialFacets) return;
    let cancelled = false;
    async function loadFacets() {
      try {
        const nextFacets = await apiRequest<JobFacets>('/api/discovery/job-facets');
        if (!cancelled) setFetchedFacets(nextFacets);
      } catch (loadError) {
        if (!cancelled) setFacetError(getUserFacingError(loadError, t('unableLoadJobs')));
      }
    }
    void loadFacets();
    return () => {
      cancelled = true;
    };
  }, [initialFacets, t]);

  useEffect(() => {
    if (usesServerResult) return;
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams(fetchQuery);
        params.set('limit', '20');
        const endpoint = sortMode === 'relevance' ? '/api/candidates/me/jobs' : '/api/jobs';
        const nextResult = await apiRequest<JobsResult>(`${endpoint}?${params}`, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setSnapshot({ key: fetchKey, result: nextResult, error: null });
        }
      } catch (loadError) {
        if (controller.signal.aborted) return;
        const message = getUserFacingError(loadError, t('unableLoadJobs'));
        // A failed background refresh keeps the list already on screen.
        setSnapshot((previous) =>
          previous?.key === fetchKey && previous.result
            ? previous
            : { key: fetchKey, result: null, error: message },
        );
      }
    }
    void load();
    return () => controller.abort();
  }, [fetchKey, fetchQuery, sortMode, usesServerResult, reloadToken, t]);

  useEffect(() => {
    if (sortMode !== 'relevance') return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setReloadToken((value) => value + 1);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = pendingCvCount > 0 ? window.setInterval(refresh, PENDING_CV_POLL_MS) : null;
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [sortMode, pendingCvCount]);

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

  // Search interest is recorded only for explicit user actions, from the complete next
  // filter state. Failures never affect the search itself.
  const recordSearch = useCallback(
    (changes: Record<string, string | null | undefined>) => {
      if (!isCandidate) return;
      const merged = { ...queryValues } as Record<string, unknown>;
      for (const [key, value] of Object.entries(changes)) {
        merged[key] =
          key === 'industryId' || key === 'skillId' ? (value ? [value] : null) : value || null;
      }
      const text = (key: string) => {
        const value = merged[key];
        return typeof value === 'string' && value.trim() ? value.trim() : undefined;
      };
      const list = (key: string) => {
        const value = merged[key];
        return Array.isArray(value) && value.length > 0 ? (value as string[]) : undefined;
      };
      const months = (key: string) => {
        const value = Number(text(key));
        return text(key) !== undefined && Number.isInteger(value) ? value : undefined;
      };
      const salaryCurrency = text('salaryCurrency');
      const salaryMinValue = Number(text('salaryMin'));
      const body = {
        q: text('q'),
        locationId: text('locationId'),
        companyId: text('companyId'),
        industryId: list('industryId'),
        employmentType: text('employmentType'),
        workplaceType: text('workplaceType'),
        skillId: list('skillId'),
        experienceMinMonths: months('experienceMinMonths'),
        experienceMaxMonths: months('experienceMaxMonths'),
        salaryCurrency,
        salaryMin:
          salaryCurrency && text('salaryMin') !== undefined && Number.isInteger(salaryMinValue)
            ? salaryMinValue
            : undefined,
      };
      if (!body.q && !body.industryId && !body.skillId) return;
      apiRequest<void>(SEARCH_SIGNALS_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
        .then(() => setReloadToken((value) => value + 1))
        .catch(() => undefined);
    },
    [isCandidate, queryValues],
  );

  function changeSort(next: SortMode) {
    updateParams({ sort: next === 'relevance' ? null : next });
  }

  function retry() {
    setSnapshot(null);
    setFacetError(null);
    setReloadToken((value) => value + 1);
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
  const locationName = useLocationName(queryValues.locationId);
  const selected = [
    queryValues.q ? { keys: ['q'], label: t('searchChip', { query: queryValues.q }) } : null,
    queryValues.locationId
      ? {
          keys: ['locationId'],
          label: t('locationChip', { location: locationName ?? '…' }),
        }
      : null,
    queryValues.companyId
      ? {
          keys: ['companyId'],
          label:
            result?.items.find((job) => job.company.id === queryValues.companyId)?.company.name ??
            t('company'),
        }
      : null,
    filters.industryId
      ? {
          keys: ['industryId'],
          label:
            facets?.industries.find((item) => item.id === filters.industryId)?.name ??
            t('industry'),
        }
      : null,
    filters.employmentType
      ? { keys: ['employmentType'], label: labels.employmentType(filters.employmentType) }
      : null,
    filters.workplaceType
      ? { keys: ['workplaceType'], label: labels.workplaceType(filters.workplaceType) }
      : null,
    filters.skillId
      ? {
          keys: ['skillId'],
          label: facets?.skills.find((item) => item.id === filters.skillId)?.name ?? t('skill'),
        }
      : null,
    experienceValue
      ? {
          keys: ['experienceMinMonths', 'experienceMaxMonths'],
          label:
            rangeOptions.experience.find((item) => item.value === experienceValue)?.label ??
            t('experience'),
        }
      : null,
    salaryValue
      ? {
          keys: ['salaryCurrency', 'salaryMin'],
          label:
            rangeOptions.salary.find((item) => item.value === salaryValue)?.label ?? t('salary'),
        }
      : null,
  ].filter((item): item is { keys: string[]; label: string } => !!item);

  return (
    <div className="layout-container flex flex-col gap-4 px-4 py-6 sm:px-6 md:py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          <h1 className="text-display text-2xl sm:text-3xl">{t('title')}</h1>
        </div>
        {result ? (
          <Badge variant="outline" className="tabular-nums">
            {t('rolesCount', { count: format.number(result.pagination.total) })}
          </Badge>
        ) : null}
      </div>

      <div className="min-w-0">
        <PublicJobSearchForm
          key={`${queryValues.q ?? ''}|${queryValues.locationId ?? ''}`}
          initialQuery={queryValues.q ?? ''}
          initialLocationId={queryValues.locationId ?? ''}
          onSubmit={(nextQuery, nextLocationId) => {
            updateParams({ q: nextQuery, locationId: nextLocationId });
            recordSearch({ q: nextQuery.trim(), locationId: nextLocationId });
          }}
          submitLabel={t('search')}
        />
      </div>

      <JobsFilterPanel
        facets={facets}
        filters={filters}
        totalActiveCount={selected.length}
        advancedCount={advancedCount}
        onChange={(changes) => {
          updateParams(changes);
          if (changes.industryId) recordSearch(changes);
        }}
        onAdvancedApply={(changes) => {
          updateParams(changes);
          if (changes.skillId && changes.skillId !== filters.skillId) recordSearch(changes);
        }}
        onClearAll={() => {
          void setQueryValues(CLEAR_ALL_VALUES);
        }}
      />
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {selected.map((item) => (
            <Badge key={item.keys.join(':')} variant="outline" className="gap-1 pr-1">
              <span className="max-w-48 truncate">{item.label}</span>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() =>
                  updateParams(Object.fromEntries(item.keys.map((key) => [key, null])))
                }
                aria-label={`${t('removeFilter')}: ${item.label}`}
              >
                <X />
              </Button>
            </Badge>
          ))}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void setQueryValues(CLEAR_ALL_VALUES);
            }}
          >
            {t('clearAll')}
          </Button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-4 border-b pb-2">
        <p className="text-sm text-muted-foreground">
          {result
            ? t('publishedJobs', { count: format.number(result.pagination.total) })
            : t('loadingJobs')}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isCandidate ? (
            <JobPersonalizationSettings
              onChanged={() => {
                updateParams({});
                setReloadToken((value) => value + 1);
              }}
            />
          ) : null}
          <Select value={sortMode} onValueChange={(value) => changeSort(value as SortMode)}>
            <SelectTrigger size="sm" className="w-40" aria-label={t('sortJobs')}>
              <SelectValue>
                {(value) =>
                  value === 'oldest'
                    ? t('oldestFirst')
                    : value === 'relevance'
                      ? t('personalization.relevant')
                      : t('newestFirst')
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {isCandidate ? (
                <SelectItem value="relevance">{t('personalization.relevant')}</SelectItem>
              ) : null}
              <SelectItem value="latest">{t('newestFirst')}</SelectItem>
              <SelectItem value="oldest">{t('oldestFirst')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {sortMode === 'relevance' && personalization && personalization.status !== 'APPLIED' ? (
        <p className="text-sm text-muted-foreground">{t('personalization.notEnough')}</p>
      ) : null}
      {sortMode === 'relevance' && pendingCvCount > 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('personalization.updatingFromCv')}
        </p>
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{t('unableLoadJobs')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <div className="col-start-2 mt-2">
            <Button variant="outline" size="sm" onClick={retry}>
              {t('personalization.retry')}
            </Button>
          </div>
        </Alert>
      ) : null}
      {loading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : null}
      {!loading && !error && result?.items.length === 0 ? (
        <PageEmptyState
          icon={<BriefcaseBusiness />}
          title={t('noJobsFound')}
          description={t('noJobsDescription')}
        >
          {selected.length > 0 ? (
            <Button
              variant="outline"
              onClick={() => {
                void setQueryValues(CLEAR_ALL_VALUES);
              }}
            >
              {t('clearAll')}
            </Button>
          ) : null}
        </PageEmptyState>
      ) : null}
      {!loading && !error && result?.items.length ? (
        <ItemGroup className="gap-2">
          {result.items.map((job) => (
            <JobListItem
              key={job.id}
              job={job}
              reasons={isPersonalizedItem(job) ? job.personalization.reasons : []}
            />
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
