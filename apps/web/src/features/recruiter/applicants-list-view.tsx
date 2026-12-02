'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { Columns3, Table2, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Avatar, AvatarFallback } from '@hiresense/ui/components/avatar';
import { Button } from '@hiresense/ui/components/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@hiresense/ui/components/toggle-group';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import type { FilterField } from '@/components/reui/filters/filters-types';
import { Frame, FramePanel } from '@/components/reui/frame';
import { TableFilters } from '@/components/reui/table-filters';
import { PageHeader } from '@/components/page/page-header';
import type { RecruiterApplicationsResponse, RecruiterRankingWarning } from '@hiresense/types';
import type { RecruitmentStageOption } from '@/features/recruiter/types';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import { ResumeAnalysisControl } from '@/features/resume-profile/resume-analysis-control';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

const ApplicantsBoard = dynamic(
  () => import('@/features/recruiter/applicants-board').then((module) => module.ApplicantsBoard),
  {
    ssr: false,
    loading: () => (
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    ),
  },
);

const BOARD_LIMIT = 50;

type SortMode = 'APPLIED_DESC' | 'APPLIED_ASC' | 'MATCH_DESC' | 'MATCH_ASC';
type RecruiterApplicationItem = RecruiterApplicationsResponse['items'][number];
export type ApplicantsListScope =
  { kind: 'ALL' } | { kind: 'JOB'; companyId: string; jobId: string };

const RANKING_WARNING_KEYS = {
  NO_MATCH_RESULT: 'rankingWarningNoMatch',
  INCOMPATIBLE_PIPELINE: 'rankingWarningIncompatible',
  MATCH_INCOMPLETE: 'rankingWarningIncomplete',
  STALE_JOB_VERSION: 'rankingWarningStaleJobVersion',
  STALE_RESUME_PARSE: 'rankingWarningStaleResume',
  COMPONENT_UNAVAILABLE: 'rankingWarningComponentUnavailable',
  COMPONENT_UNKNOWN: 'rankingWarningComponentUnknown',
} as const satisfies Record<RecruiterRankingWarning, string>;

function isMatchSort(sortMode: SortMode) {
  return sortMode === 'MATCH_DESC' || sortMode === 'MATCH_ASC';
}

function rankingWarningLabel(
  t: ReturnType<typeof useTranslations>,
  warnings: RecruiterRankingWarning[],
) {
  const first = warnings[0];
  const key = first ? RANKING_WARNING_KEYS[first] : undefined;
  return key ? t(key) : t('noCompatibleScore');
}

function ApplicantIdentity({ item }: { item: RecruiterApplicationItem }) {
  const t = useTranslations('recruiter');
  const initials = item.candidate.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar size="sm">
        <AvatarFallback>{initials}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <div className="truncate font-medium">{item.candidate.fullName}</div>
        <div className="truncate text-xs text-muted-foreground">
          {item.candidate.headline ?? t('candidate')}
        </div>
      </div>
    </div>
  );
}

function RankingSummary({ item }: { item: RecruiterApplicationItem }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const evidence = item.ranking.evidenceSummary?.requiredSkills ?? null;
  const degraded =
    item.ranking.warnings.includes('COMPONENT_UNAVAILABLE') ||
    item.ranking.warnings.includes('COMPONENT_UNKNOWN');
  if (!item.ranking.rankable || item.ranking.score == null)
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge variant="outline">{t('notRanked')}</Badge>
        <div className="text-xs text-muted-foreground">
          {rankingWarningLabel(t, item.ranking.warnings)}
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="font-semibold tabular-nums text-foreground"
          aria-label={t('matchScoreLabel', {
            score: format.number(item.ranking.score, {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }),
          })}
        >
          {format.number(item.ranking.score, {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          })}
        </span>
        {degraded ? <Badge variant="warning-light">{t('partialSignals')}</Badge> : null}
      </div>
      {evidence && evidence.total > 0 ? (
        <div className="text-xs text-muted-foreground">
          {t('evidenceSummary', {
            matched: format.number(evidence.matched),
            total: format.number(evidence.total),
            partial:
              evidence.partial > 0
                ? t('evidencePartial', { count: format.number(evidence.partial) })
                : '',
            missing:
              evidence.missing > 0
                ? t('evidenceMissing', { count: format.number(evidence.missing) })
                : '',
            unknown:
              evidence.unknown > 0
                ? t('evidenceUnknown', { count: format.number(evidence.unknown) })
                : '',
          })}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">{t('noRequiredSignals')}</div>
      )}
    </div>
  );
}

export function ApplicantsListView(props: {
  scope?: ApplicantsListScope;
  companyId?: string;
  jobId?: string;
}) {
  const scope: ApplicantsListScope =
    props.scope ??
    (props.companyId && props.jobId
      ? { kind: 'JOB', companyId: props.companyId, jobId: props.jobId }
      : { kind: 'ALL' });
  const isSingleJob = scope.kind === 'JOB';
  const companyId = isSingleJob ? scope.companyId : undefined;
  const jobId = isSingleJob ? scope.jobId : undefined;

  const t = useTranslations('recruiter');
  const tCommon = useTranslations('common');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [response, setResponse] = useState<RecruiterApplicationsResponse | null>(null);
  const [stages, setStages] = useState<RecruitmentStageOption[]>([]);
  const [activeTab, setActiveTab] = useState<'ALL' | 'UNSEEN' | 'IN_PROGRESS'>('ALL');
  const [stageId, setStageId] = useState('');
  const [jobVersionId, setJobVersionId] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('APPLIED_DESC');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [view, setView] = useQueryState(
    'view',
    parseAsStringLiteral(['table', 'board'] as const)
      .withDefault('table')
      .withOptions({ history: 'replace' }),
  );
  const boardMode = isSingleJob && view === 'board';
  const [minScore, setMinScore] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [scopedError, setScopedError] = useState<{ key: string; message: string } | null>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const stagesKey = stages.map((stage) => `${stage.id}:${stage.code}`).join('|');
  const requestKey = JSON.stringify([
    activeTab,
    boardMode,
    companyId ?? '',
    jobId ?? '',
    jobVersionId,
    minScore,
    page,
    pageSize,
    sortMode,
    stageId,
    stagesKey,
  ]);
  const skipLoad = isMatchSort(sortMode) && !jobVersionId;
  const loading = !skipLoad && loadedKey !== requestKey;
  const error = scopedError?.key === requestKey ? scopedError.message : null;
  const latestKey = useRef(requestKey);
  useEffect(() => {
    latestKey.current = requestKey;
  }, [requestKey]);

  useEffect(() => {
    let cancelled = false;
    async function checkAuth() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) router.replace('/login');
      } catch (loadError) {
        if (!cancelled) {
          setScopedError({
            key: latestKey.current,
            message: getUserFacingError(loadError, t('applicantsLoadError')),
          });
        }
      }
    }
    void checkAuth();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    async function loadStages() {
      if (!companyId) return;
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) return;
        const nextStages = await apiRequest<RecruitmentStageOption[]>(
          `/api/companies/${companyId}/recruitment-stages`,
        );
        if (!cancelled) setStages(nextStages);
      } catch (loadError) {
        if (!cancelled)
          setScopedError({
            key: latestKey.current,
            message: getUserFacingError(loadError, t('stagesLoadError')),
          });
      }
    }
    void loadStages();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  // Fetches the current page; a silent refresh keeps the table that is already shown.
  const fetchPage = useCallback(
    async (signal: AbortSignal) => {
      try {
        const session = await fetchMe();
        if (signal.aborted) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) return;
        const params = new URLSearchParams({
          page: String(boardMode ? 1 : page),
          limit: String(boardMode ? BOARD_LIMIT : pageSize),
          sortBy: isMatchSort(sortMode) ? 'MATCH_SCORE' : 'APPLIED_AT',
          sortDirection: sortMode === 'APPLIED_ASC' || sortMode === 'MATCH_ASC' ? 'asc' : 'desc',
        });
        if (companyId) params.set('companyIds', companyId);
        if (jobId) params.set('jobIds', jobId);
        if (activeTab === 'UNSEEN') params.set('viewStatus', 'UNSEEN');
        if (activeTab === 'IN_PROGRESS') {
          params.set('stageCodes', 'SCREENING,SHORTLISTED,INTERVIEW,OFFER');
        }
        const selectedStage = stages.find((stage) => stage.id === stageId);
        if (selectedStage) params.set('stageCodes', selectedStage.code);
        if (jobVersionId) params.set('jobVersionId', jobVersionId);
        if (minScore > 0 && jobVersionId) params.set('minScore', String(minScore));
        const result = await apiRequest<RecruiterApplicationsResponse>(
          `/api/recruiter/applications?${params}`,
          { signal },
        );
        if (signal.aborted) return;
        setResponse(result);
        setScopedError((current) => (current?.key === requestKey ? null : current));
        setLoadedKey(requestKey);
        loadedKeyRef.current = requestKey;
      } catch (loadError) {
        if (signal.aborted) return;
        if (loadedKeyRef.current !== requestKey) {
          setScopedError({
            key: requestKey,
            message: getUserFacingError(loadError, t('applicantsLoadError')),
          });
          setLoadedKey(requestKey);
        }
      }
    },
    [
      activeTab,
      boardMode,
      companyId,
      jobId,
      jobVersionId,
      minScore,
      page,
      pageSize,
      requestKey,
      sortMode,
      stageId,
      stages,
      t,
    ],
  );

  useEffect(() => {
    if (skipLoad) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; state is set when the request starts
    void fetchPage(controller.signal);
    return () => controller.abort();
  }, [fetchPage, skipLoad]);

  // Other actors' inbox changes, personal seen state and analysis/match runs reload the same
  // page silently; filters, sort and page stay exactly as the user left them.
  const { refreshNow } = useRealtimeInvalidation({
    key: `recruiter-applicants:${requestKey}`,
    topics: ['recruiter:applications', 'me'],
    resources: ['applications', 'matching', 'resume-analysis', 'interviews'],
    mode: 'collection',
    enabled: !skipLoad,
    refresh: fetchPage,
  });

  const items = response?.items ?? [];
  const pagination = response?.pagination;
  const rankingEnabled = isMatchSort(sortMode);
  // Remount the board when server data changes so its local columns resync.
  const boardKey = items.map((item) => `${item.id}:${item.currentStage.id}`).join('|');

  function retryLoad() {
    setScopedError(null);
    void fetchPage(new AbortController().signal);
  }

  function changeSort(value: string | null) {
    if (!value) return;
    const next = value as SortMode;
    if (isMatchSort(next) && !jobVersionId) {
      setScopedError({ key: requestKey, message: t('jobVersionRequired') });
      return;
    }
    setSortMode(next);
    setPage(1);
  }
  const filterFields: FilterField[] = [
    {
      id: 'jobVersionId',
      label: t('filterByJobVersion'),
      type: 'select',
      options:
        response?.jobVersions.map((version) => ({
          value: version.id,
          label: t('jobVersionLabel', {
            version: format.number(version.versionNo),
            status: labels.jobVersionStatus(version.versionStatus),
          }),
        })) ?? [],
    },
    {
      id: 'activeTab',
      label: t('status'),
      type: 'select',
      options: [
        { value: 'UNSEEN', label: t('tabUnseen') },
        { value: 'IN_PROGRESS', label: t('tabInProgress') },
      ],
    },
    ...(stages.length > 0
      ? [
          {
            id: 'stageId',
            label: t('filterByStage'),
            type: 'select' as const,
            options: stages.map((stage) => ({
              value: stage.id,
              label: labels.recruitmentStage(stage.code, stage.name),
            })),
          },
        ]
      : []),
    ...(jobVersionId
      ? [{ id: 'minScore', label: t('minScoreSliderLabel'), type: 'number' as const }]
      : []),
  ];

  const columns: AppDataGridColumn<RecruiterApplicationItem>[] = [
    {
      id: 'candidate',
      header: t('candidate'),
      size: 260,
      cell: ({ row }) => (
        <div className="flex flex-col gap-1 py-1">
          <ApplicantIdentity item={row.original} />
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{row.original.jobVersion.title}</span>
            {row.original.viewedAt === null ? (
              <Badge variant="info-light">{t('unseen')}</Badge>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      id: 'company',
      header: t('companies'),
      size: 160,
      cell: ({ row }) => (
        <span className="whitespace-normal text-xs font-medium">{row.original.company.name}</span>
      ),
    },
    {
      id: 'resume',
      header: t('resume'),
      size: 220,
      cell: ({ row }) => (
        <div className="flex flex-col gap-1.5 whitespace-normal py-1 text-xs text-muted-foreground">
          <span>
            {t('resumeVersion', {
              name: row.original.resumeVersion.resume.name,
              version: format.number(row.original.resumeVersion.versionNo),
            })}
          </span>
          <ResumeAnalysisControl
            analysisPath={`/api/companies/${row.original.company.id}/applications/${row.original.id}/resume/analysis`}
            initial={row.original.resumeAnalysis}
            background={false}
            onChanged={refreshNow}
          />
        </div>
      ),
    },
    {
      id: 'applied',
      header: t('applied'),
      size: 120,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {format.date(row.original.appliedAt)}
        </span>
      ),
    },
    {
      id: 'stage',
      header: t('stage'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.currentStage.code ?? row.original.currentStage.name}
          label={labels.recruitmentStage(
            row.original.currentStage.code,
            row.original.currentStage.name,
          )}
        />
      ),
    },
    {
      id: 'match',
      header: t('match'),
      size: 220,
      cell: ({ row }) => (
        <div className="whitespace-normal py-1">
          <RankingSummary item={row.original} />
        </div>
      ),
    },
    {
      id: 'action',
      header: () => <span className="sr-only">{t('action')}</span>,
      size: 100,
      cell: ({ row }) => (
        <Button
          nativeButton={false}
          size="sm"
          variant="ghost"
          render={
            <Link
              href={`/recruiter/companies/${row.original.company.id}/applications/${row.original.id}`}
            />
          }
        >
          {t('review')}
        </Button>
      ),
    },
  ];

  const emptyState = (
    <PageEmptyState
      title={t('noApplicantsTitle')}
      description={t('noApplicantsDescription')}
      icon={<Users />}
    >
      <Button
        nativeButton={false}
        variant="outline"
        render={
          <Link
            href={companyId ? `/recruiter/companies/${companyId}/jobs` : '/recruiter/companies'}
          />
        }
      >
        {companyId ? t('viewJobs') : t('viewCompanies')}
      </Button>
    </PageEmptyState>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={isSingleJob ? t('applicantsTitle') : t('applicationsInbox')}
        description={t('applicantsDescription')}
      />
      <div className="flex flex-wrap items-start gap-3">
        <TableFilters
          className="min-w-0 flex-1"
          fields={filterFields}
          values={{
            jobVersionId,
            stageId,
            activeTab: activeTab === 'ALL' ? '' : activeTab,
            minScore: jobVersionId && minScore > 0 ? String(minScore) : '',
          }}
          onChange={(values) => {
            const nextJobVersionId = values.jobVersionId ?? '';
            setJobVersionId(nextJobVersionId);
            setStageId(values.stageId ?? '');
            setActiveTab((values.activeTab || 'ALL') as typeof activeTab);
            setMinScore(
              nextJobVersionId ? Math.min(100, Math.max(0, Number(values.minScore) || 0)) : 0,
            );
            if (!nextJobVersionId && rankingEnabled) setSortMode('APPLIED_DESC');
            setPage(1);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sortMode} onValueChange={changeSort}>
            <SelectTrigger className="w-48" aria-label={t('sortApplicants')}>
              <SelectValue>
                {(value) =>
                  value === 'APPLIED_DESC'
                    ? t('sortNewest')
                    : value === 'APPLIED_ASC'
                      ? t('sortOldest')
                      : value === 'MATCH_DESC'
                        ? t('sortMatchHighLow')
                        : t('sortMatchLowHigh')
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="APPLIED_DESC">{t('sortNewest')}</SelectItem>
              <SelectItem value="APPLIED_ASC">{t('sortOldest')}</SelectItem>
              <SelectItem value="MATCH_DESC" disabled={!jobVersionId}>
                {t('sortMatchHighLow')}
              </SelectItem>
              <SelectItem value="MATCH_ASC" disabled={!jobVersionId}>
                {t('sortMatchLowHigh')}
              </SelectItem>
            </SelectContent>
          </Select>
          {isSingleJob ? (
            <ToggleGroup
              variant="outline"
              spacing={0}
              value={[view]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === 'table' || value === 'board') {
                  void setView(value);
                  setPage(1);
                }
              }}
            >
              <ToggleGroupItem value="table" aria-label={t('viewTable')}>
                <Table2 />
                {t('viewTable')}
              </ToggleGroupItem>
              <ToggleGroupItem value="board" aria-label={t('viewBoard')}>
                <Columns3 />
                {t('viewBoard')}
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}
        </div>
      </div>
      {rankingEnabled ? (
        <Alert>
          <AlertTitle>{t('decisionRankingTitle')}</AlertTitle>
          <AlertDescription>{t('decisionRankingDescription')}</AlertDescription>
        </Alert>
      ) : null}
      {boardMode ? (
        <>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{error}</span>
                <Button variant="outline" size="sm" onClick={retryLoad}>
                  {tCommon('retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {!error && pagination && pagination.total > BOARD_LIMIT ? (
            <Alert>
              <AlertDescription>
                {t('boardLimited', { count: format.number(BOARD_LIMIT) })}
              </AlertDescription>
            </Alert>
          ) : null}
          {loading || (stages.length === 0 && !error) ? (
            <div className="flex gap-4 overflow-x-auto">
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-80 w-72 shrink-0" />
              ))}
            </div>
          ) : null}
          {!loading && !error && stages.length > 0 && items.length === 0 ? emptyState : null}
          {!loading && !error && stages.length > 0 && items.length > 0 ? (
            <ApplicantsBoard
              key={boardKey}
              items={items}
              stages={stages}
              onMoved={() => void refreshNow()}
            />
          ) : null}
        </>
      ) : (
        <Frame>
          <FramePanel className="p-0">
            <AppDataGrid
              columns={columns}
              data={items}
              getRowId={(row) => row.id}
              loading={loading}
              error={error}
              onRetry={retryLoad}
              minWidth={1000}
              empty={emptyState}
              pagination={
                pagination
                  ? {
                      page: pagination.page,
                      pageSize: pagination.limit,
                      pageSizes: [20, 50],
                      total: pagination.total,
                      onPageChange: setPage,
                      onPageSizeChange: (size) => {
                        setPageSize(size);
                        setPage(1);
                      },
                    }
                  : undefined
              }
            />
          </FramePanel>
        </Frame>
      )}
    </div>
  );
}
