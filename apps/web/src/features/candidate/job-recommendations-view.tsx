'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, Filter } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  CandidateRecommendationItemsResponse,
  CandidateRecommendationRunView,
} from '@hiresense/types';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { ItemGroup, ItemSeparator } from '@hiresense/ui/components/item';
import { Label } from '@hiresense/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { LocationCascader } from '@/components/location/location-cascader';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { CategoryFilter } from '@/components/reui/category-filter';
import { Frame, FrameFooter, FramePanel } from '@/components/reui/frame';
import { PagePagination } from '@/components/reui/page-pagination';
import { IndustryFilter } from '@/features/candidate/recommendation-industry-filter';
import { RecommendationItem } from '@/features/candidate/recommendation-item';
import {
  RecommendationRunStatus,
  WARNING_MESSAGE_KEYS,
  WarningMessages,
} from '@/features/candidate/recommendation-run-status';
import type { ResumeListItem } from '@/features/candidate/types';
import type { PublicJobListItem } from '@/features/public/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import {
  ApiError,
  apiRequest,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

type RecommendationFilters = {
  employmentType: string;
  workplaceType: string;
  locationId: string;
  industryId: string;
};

const EMPTY_FILTERS: RecommendationFilters = {
  employmentType: '',
  workplaceType: '',
  locationId: '',
  industryId: '',
};
const EMPLOYMENT_TYPES = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'INTERNSHIP',
  'TEMPORARY',
  'FREELANCE',
  'OTHER',
] as const;
const WORKPLACE_TYPES = ['ONSITE', 'HYBRID', 'REMOTE'] as const;
const BASE_PATH = '/api/candidates/me/job-recommendations/runs';
/** The run fields that can change which items (and what coverage) the result page shows. */
function itemSignature(run: CandidateRecommendationRunView): string {
  return JSON.stringify([run.status, run.phase, run.completion, run.coverage, run.warnings]);
}

export function JobRecommendationsView() {
  const t = useTranslations('candidate.groundedRecommendations');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [initialAttempt, setInitialAttempt] = useState(0);
  const [resumeVersionId, setResumeVersionId] = useState('DEFAULT');
  const [draftFilters, setDraftFilters] = useState<RecommendationFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<RecommendationFilters>(EMPTY_FILTERS);
  const [generationAttempt, setGenerationAttempt] = useState(0);
  const [activeRun, setActiveRun] = useState<{
    context: string;
    run: CandidateRecommendationRunView;
  } | null>(null);
  const [response, setResponse] =
    useState<CandidateRecommendationItemsResponse<PublicJobListItem> | null>(null);
  const [page, setPage] = useState(1);
  const [pageRefresh, setPageRefresh] = useState(0);
  const [pageLoading, setPageLoading] = useState(false);
  const [generationFailure, setGenerationFailure] = useState<{
    context: string;
    message: string;
    unavailable: boolean;
  } | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const generation = useRef(0);
  const mode = useRef<CandidateRecommendationItemsResponse<PublicJobListItem>['mode'] | null>(null);
  const lastRun = useRef<CandidateRecommendationRunView | null>(null);
  const context = JSON.stringify({ resumeVersionId, filters, generationAttempt });
  const run = activeRun?.context === context ? activeRun.run : null;
  const runId = run?.id;
  const processing = run?.status === 'PENDING' || run?.status === 'PROCESSING';
  const generationError = generationFailure?.context === context ? generationFailure.message : null;
  const serviceUnavailable =
    generationFailure?.context === context && generationFailure.unavailable;
  const generating = authorized && !run && !generationError;

  useEffect(() => {
    const controller = new AbortController();
    async function initialize() {
      setInitialLoading(true);
      setInitialError(null);
      setAuthorized(false);
      try {
        const session = await fetchMe();
        if (controller.signal.aborted) return;
        if (!session || !hasWorkspaceAccess(session, 'candidate')) {
          router.replace('/login');
          return;
        }
        const items = await apiRequest<ResumeListItem[]>('/api/resumes', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setResumes(items.filter((item) => item.currentVersion != null));
        setAuthorized(true);
      } catch (error) {
        if (!controller.signal.aborted)
          setInitialError(getUserFacingError(error, t('initialLoadError')));
      } finally {
        if (!controller.signal.aborted) setInitialLoading(false);
      }
    }
    void initialize();
    return () => controller.abort();
  }, [router, initialAttempt, t]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const currentGeneration = ++generation.current;
    async function generate() {
      try {
        const result = await apiRequest<{ run: CandidateRecommendationRunView; reused: boolean }>(
          BASE_PATH,
          {
            method: 'POST',
            signal: controller.signal,
            body: JSON.stringify({
              ...(resumeVersionId !== 'DEFAULT' ? { resumeVersionId } : {}),
              ...(filters.employmentType ? { employmentType: filters.employmentType } : {}),
              ...(filters.workplaceType ? { workplaceType: filters.workplaceType } : {}),
              ...(filters.locationId ? { locationId: filters.locationId } : {}),
              ...(filters.industryId ? { industryId: [filters.industryId] } : {}),
            }),
          },
        );
        if (controller.signal.aborted || generation.current !== currentGeneration) return;
        setPage(1);
        setResponse(null);
        setPageError(null);
        setPollError(null);
        mode.current = null;
        lastRun.current = result.run;
        setActiveRun({ context, run: result.run });
      } catch (error) {
        if (controller.signal.aborted || generation.current !== currentGeneration) return;
        setGenerationFailure({
          context,
          message: getUserFacingError(error, t('loadError')),
          unavailable: error instanceof ApiError && error.status === 503,
        });
      }
    }
    void generate();
    return () => controller.abort();
  }, [authorized, context, filters, resumeVersionId, t]);

  // Run status/progress changes arrive as invalidations; each one reloads the run snapshot over
  // REST. The item page is only refetched when the run changed in a way that can affect items,
  // so identical snapshots never reset pagination or flash the list.
  const { refreshNow } = useRealtimeInvalidation({
    key: `candidate-recommendations:${runId ?? ''}`,
    topics: ['me'],
    resources: ['recommendations'],
    entityId: runId,
    mode: 'active-run',
    active: processing,
    enabled: Boolean(runId),
    refresh: async (signal) => {
      const currentGeneration = generation.current;
      try {
        const next = await apiRequest<CandidateRecommendationRunView>(`${BASE_PATH}/${runId}`, {
          signal,
        });
        if (signal.aborted || generation.current !== currentGeneration) return;
        const previous = lastRun.current;
        if (previous && JSON.stringify(previous) === JSON.stringify(next)) {
          setPollError(null);
          return;
        }
        lastRun.current = next;
        setActiveRun({ context, run: next });
        setPollError(null);
        if (!previous || itemSignature(previous) !== itemSignature(next))
          setPageRefresh((value) => value + 1);
      } catch (error) {
        if (signal.aborted || generation.current !== currentGeneration) return;
        setPollError(getUserFacingError(error, t('pollError')));
        throw error;
      }
    },
  });

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    const currentGeneration = generation.current;
    async function loadPage() {
      setPageLoading(true);
      setPageError(null);
      try {
        const next = await apiRequest<CandidateRecommendationItemsResponse<PublicJobListItem>>(
          `${BASE_PATH}/${runId}/items?${new URLSearchParams({ page: String(page), limit: '20' })}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || generation.current !== currentGeneration) return;
        const changedMode = mode.current !== null && mode.current !== next.mode;
        mode.current = next.mode;
        if (changedMode && page !== 1) {
          setResponse(null);
          setPage(1);
          return;
        }
        setResponse(next);
      } catch (error) {
        if (controller.signal.aborted || generation.current !== currentGeneration) return;
        setPageError(getUserFacingError(error, t('itemsError')));
      } finally {
        if (!controller.signal.aborted && generation.current === currentGeneration)
          setPageLoading(false);
      }
    }
    void loadPage();
    return () => controller.abort();
  }, [runId, context, page, pageRefresh, t]);

  function applyFilters() {
    const next = draftFilters;
    setDraftFilters(next);
    setFilters((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }

  function clearFilters() {
    setDraftFilters(EMPTY_FILTERS);
    setFilters((current) =>
      JSON.stringify(current) === JSON.stringify(EMPTY_FILTERS) ? current : EMPTY_FILTERS,
    );
  }

  const coverage = run?.coverage;
  const items =
    response &&
    response.runId === runId &&
    response.pagination.page === page &&
    !(run?.status === 'SUCCEEDED' && response.mode !== 'ASSESSED')
      ? response
      : null;
  const warningCodes = [...new Set([...(run?.warnings ?? []), ...(items?.warnings ?? [])])];
  const knownWarnings = warningCodes.filter((code) => Object.hasOwn(WARNING_MESSAGE_KEYS, code));
  const emptyKey = processing
    ? 'pendingEmpty'
    : run?.status === 'FAILED'
      ? 'failedEmpty'
      : coverage?.eligibleTotal === 0
        ? 'noEligible'
        : coverage?.rankedTotal === 0
          ? 'noRelated'
          : 'noVisible';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader serif title={t('title')} description={t('description')} />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Filter className="size-4" />
            {t('contextTitle')}
          </CardTitle>
          <CardDescription>{t('contextDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
            <Label htmlFor="recommendation-resume">{t('resumeLabel')}</Label>
            <Select
              value={resumeVersionId}
              disabled={!authorized}
              onValueChange={(value) => {
                if (value) setResumeVersionId(value);
              }}
            >
              <SelectTrigger
                id="recommendation-resume"
                aria-label={t('resumeAria')}
                className="w-full"
              >
                <SelectValue>
                  {(value) => {
                    if (value === 'DEFAULT') return t('defaultResume');
                    const resume = resumes.find((item) => item.currentVersion?.id === value);
                    return resume
                      ? t('resumeVersion', {
                          name: resume.name,
                          version: format.number(resume.currentVersion?.versionNo ?? 0),
                        })
                      : t('resumeFallback');
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEFAULT">{t('defaultResume')}</SelectItem>
                {resumes.map((resume) =>
                  resume.currentVersion ? (
                    <SelectItem key={resume.currentVersion.id} value={resume.currentVersion.id}>
                      {t('resumeVersion', {
                        name: resume.name,
                        version: format.number(resume.currentVersion.versionNo),
                      })}
                      {resume.isDefault ? t('defaultSuffix') : ''}
                    </SelectItem>
                  ) : null,
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="recommendation-location">{t('locationLabel')}</Label>
            <LocationCascader
              id="recommendation-location"
              value={draftFilters.locationId}
              ariaLabel={t('locationLabel')}
              onChange={(selection) =>
                setDraftFilters((current) => ({ ...current, locationId: selection.id }))
              }
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="recommendation-industry">{t('industryLabel')}</Label>
            <IndustryFilter
              industries={activeRun?.run.filterOptions.industries}
              value={draftFilters.industryId}
              onChange={(value) =>
                setDraftFilters((current) => ({ ...current, industryId: value }))
              }
              disabled={!authorized || !activeRun}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
            <Label>{t('employmentLabel')}</Label>
            <CategoryFilter
              options={[
                { value: '', label: t('anyEmployment') },
                ...EMPLOYMENT_TYPES.map((value) => ({
                  value,
                  label: labels.employmentType(value),
                })),
              ]}
              value={draftFilters.employmentType}
              onChange={(value) =>
                setDraftFilters((current) => ({ ...current, employmentType: value }))
              }
              ariaLabel={t('employmentAria')}
              size="sm"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
            <Label>{t('workplaceLabel')}</Label>
            <CategoryFilter
              options={[
                { value: '', label: t('anyWorkplace') },
                ...WORKPLACE_TYPES.map((value) => ({ value, label: labels.workplaceType(value) })),
              ]}
              value={draftFilters.workplaceType}
              onChange={(value) =>
                setDraftFilters((current) => ({ ...current, workplaceType: value }))
              }
              ariaLabel={t('workplaceAria')}
              size="sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 border-t pt-4 sm:col-span-2 sm:flex sm:justify-end">
            <Button disabled={!authorized} onClick={applyFilters}>
              {t('apply')}
            </Button>
            <Button variant="outline" disabled={!authorized} onClick={clearFilters}>
              {t('clear')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {initialError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('loadErrorTitle')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{initialError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setInitialAttempt((value) => value + 1)}
            >
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {serviceUnavailable ? (
        <Alert>
          <AlertTitle>{t('unavailableTitle')}</AlertTitle>
          <AlertDescription>{t('unavailableDescription')}</AlertDescription>
          <Button nativeButton={false} size="sm" variant="outline" render={<Link href="/jobs" />}>
            <BriefcaseBusiness />
            {t('searchJobs')}
          </Button>
        </Alert>
      ) : null}
      {generationError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('loadErrorTitle')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{generationError}</span>
            <span className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setGenerationAttempt((value) => value + 1)}
              >
                {t('retry')}
              </Button>
              <Button
                nativeButton={false}
                size="sm"
                variant="outline"
                render={<Link href="/candidate/resumes" />}
              >
                {t('manageResumes')}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      {run?.stale || run?.source.staleWarnings.length ? (
        <Alert>
          <AlertTitle>{t('staleTitle')}</AlertTitle>
          <AlertDescription>
            <p>{t('staleDescription')}</p>
            <WarningMessages codes={[...run.staleReasons, ...run.source.staleWarnings]} />
          </AlertDescription>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setGenerationAttempt((value) => value + 1)}
          >
            {t('refresh')}
          </Button>
        </Alert>
      ) : null}
      {knownWarnings.length ? (
        <Alert>
          <AlertTitle>{t('limitationsTitle')}</AlertTitle>
          <AlertDescription>
            <WarningMessages codes={knownWarnings} />
          </AlertDescription>
        </Alert>
      ) : null}
      {run && pollError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('pollErrorTitle')}</AlertTitle>
          <AlertDescription>{pollError}</AlertDescription>
          <Button size="sm" variant="outline" onClick={() => refreshNow()}>
            {t('retryStatus')}
          </Button>
        </Alert>
      ) : null}
      {run ? (
        <>
          <RecommendationRunStatus
            run={run}
            processing={processing}
            onRetry={() => setGenerationAttempt((value) => value + 1)}
          />
          {pageError ? (
            <Alert variant="destructive">
              <AlertTitle>{t('itemsErrorTitle')}</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{pageError}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPageRefresh((value) => value + 1)}
                >
                  {t('retryPage')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {items && !pageError ? (
            <Frame>
              <FramePanel className="p-0">
                {items.items.length === 0 ? (
                  <PageEmptyState
                    title={t(`${emptyKey}Title`)}
                    description={t(`${emptyKey}Description`)}
                    icon={<BriefcaseBusiness />}
                  >
                    {!processing ? (
                      <Button variant="outline" onClick={clearFilters}>
                        {t('clearFilters')}
                      </Button>
                    ) : null}
                  </PageEmptyState>
                ) : (
                  <ItemGroup>
                    {items.items.map((item, index) => (
                      <div key={item.version.id}>
                        {index > 0 ? <ItemSeparator /> : null}
                        <RecommendationItem item={item} />
                      </div>
                    ))}
                  </ItemGroup>
                )}
              </FramePanel>
              {items.pagination.total > 0 ? (
                <FrameFooter className="flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <span className="tabular-nums">
                    {t('showingRange', {
                      from: format.number(
                        Math.min(
                          (items.pagination.page - 1) * items.pagination.limit + 1,
                          items.pagination.total,
                        ),
                      ),
                      to: format.number(
                        Math.min(
                          items.pagination.page * items.pagination.limit,
                          items.pagination.total,
                        ),
                      ),
                      total: format.number(items.pagination.total),
                    })}
                  </span>
                  <PagePagination
                    className="mx-0 w-auto justify-end"
                    page={items.pagination.page}
                    totalPages={items.pagination.totalPages}
                    onPageChange={setPage}
                  />
                </FrameFooter>
              ) : null}
            </Frame>
          ) : null}
        </>
      ) : null}
      {initialLoading || generating || (pageLoading && !items) ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-16" />
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      ) : null}
    </div>
  );
}
