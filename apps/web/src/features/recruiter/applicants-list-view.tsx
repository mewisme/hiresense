'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Avatar, AvatarFallback } from '@hiresense/ui/components/avatar';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { PageHeader } from '@/components/page/page-header';
import type {
  RecruiterApplicationsResponse,
  RecruiterRankingWarning,
  RecruitmentStageOption,
} from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

type SortMode = 'APPLIED_DESC' | 'APPLIED_ASC' | 'MATCH_DESC' | 'MATCH_ASC';
type RecruiterApplicationItem = RecruiterApplicationsResponse['items'][number];

const RANKING_WARNING_LABELS: Record<RecruiterRankingWarning, string> = {
  NO_MATCH_RESULT: 'Run matching to rank',
  INCOMPATIBLE_PIPELINE: 'Matching result is not compatible',
  MATCH_INCOMPLETE: 'Matching result is incomplete',
  STALE_JOB_VERSION: 'Matching used another job version',
  STALE_RESUME_PARSE: 'Resume analysis is stale',
  COMPONENT_UNAVAILABLE: 'Some matching signals were unavailable',
  COMPONENT_UNKNOWN: 'Some matching signals are unknown',
};

function isMatchSort(sortMode: SortMode) {
  return sortMode === 'MATCH_DESC' || sortMode === 'MATCH_ASC';
}

function rankingWarningLabel(warnings: RecruiterRankingWarning[]) {
  return warnings.length > 0 ? RANKING_WARNING_LABELS[warnings[0]!] : 'No compatible score';
}

function ApplicantIdentity({ item }: { item: RecruiterApplicationItem }) {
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
          {item.candidate.headline ?? 'Candidate'}
        </div>
      </div>
    </div>
  );
}

function RankingSummary({ item }: { item: RecruiterApplicationItem }) {
  const evidence = item.ranking.evidenceSummary?.requiredSkills ?? null;
  const degraded =
    item.ranking.warnings.includes('COMPONENT_UNAVAILABLE') ||
    item.ranking.warnings.includes('COMPONENT_UNKNOWN');
  if (!item.ranking.rankable || item.ranking.score == null)
    return (
      <div className="space-y-1">
        <Badge variant="outline">Not ranked</Badge>
        <div className="text-xs text-muted-foreground">
          {rankingWarningLabel(item.ranking.warnings)}
        </div>
      </div>
    );
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="font-medium tabular-nums"
          aria-label={`Match score ${item.ranking.score.toFixed(1)}`}
        >
          {item.ranking.score.toFixed(1)}
        </span>
        {degraded ? <Badge variant="secondary">Partial signals</Badge> : null}
      </div>
      {evidence && evidence.total > 0 ? (
        <div className="text-xs text-muted-foreground">
          {evidence.matched}/{evidence.total} required matched
          {evidence.partial > 0 ? `, ${evidence.partial} partial` : ''}
          {evidence.missing > 0 ? `, ${evidence.missing} missing` : ''}
          {evidence.unknown > 0 ? `, ${evidence.unknown} unknown` : ''}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">No required skill signals</div>
      )}
    </div>
  );
}

export function ApplicantsListView({ companyId, jobId }: { companyId: string; jobId: string }) {
  const router = useRouter();
  const [response, setResponse] = useState<RecruiterApplicationsResponse | null>(null);
  const [stages, setStages] = useState<RecruitmentStageOption[]>([]);
  const [stageId, setStageId] = useState('');
  const [jobVersionId, setJobVersionId] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('APPLIED_DESC');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) router.replace('/login');
  }, [router]);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) return;
    let cancelled = false;
    apiRequest<RecruitmentStageOption[]>(`/api/companies/${companyId}/recruitment-stages`)
      .then((nextStages) => {
        if (!cancelled) setStages(nextStages.filter((stage) => stage.code !== 'WITHDRAWN'));
      })
      .catch((loadError) => {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load recruitment stages.',
          );
      });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) return;
    if (isMatchSort(sortMode) && !jobVersionId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: '20',
          sortBy: isMatchSort(sortMode) ? 'MATCH_SCORE' : 'APPLIED_AT',
          sortDirection: sortMode === 'APPLIED_ASC' || sortMode === 'MATCH_ASC' ? 'asc' : 'desc',
        });
        if (stageId) params.set('stageId', stageId);
        if (jobVersionId) params.set('jobVersionId', jobVersionId);
        const result = await apiRequest<RecruiterApplicationsResponse>(
          `/api/companies/${companyId}/jobs/${jobId}/applications?${params}`,
        );
        if (!cancelled) setResponse(result);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load applicants.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, jobId, jobVersionId, page, sortMode, stageId]);

  const items = response?.items ?? [];
  const pagination = response?.pagination;
  const rankingEnabled = isMatchSort(sortMode);

  function changeSort(value: string | null) {
    if (!value) return;
    const next = value as SortMode;
    if (isMatchSort(next) && !jobVersionId) {
      const version =
        response?.jobVersions.find((item) => item.versionStatus === 'PUBLISHED') ??
        response?.jobVersions[0];
      if (!version) {
        setError('A job version is required before applications can be ranked.');
        return;
      }
      setJobVersionId(version.id);
    }
    setSortMode(next);
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Applicants"
        description="Review candidates, filter the pipeline, and optionally prioritize compatible matching results without changing recruiter control."
        action={
          <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end">
            <Select
              value={stageId || 'ALL'}
              onValueChange={(value) => {
                if (value == null) return;
                setStageId(value === 'ALL' ? '' : value);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by stage">
                <SelectValue>
                  {(value) =>
                    value === 'ALL'
                      ? 'All stages'
                      : (stages.find((stage) => stage.id === value)?.name ?? 'All stages')
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All stages</SelectItem>
                {stages.map((stage) => (
                  <SelectItem key={stage.id} value={stage.id}>
                    {stage.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={jobVersionId || 'ALL'}
              onValueChange={(value) => {
                if (value == null) return;
                if (value === 'ALL' && rankingEnabled) setSortMode('APPLIED_DESC');
                setJobVersionId(value === 'ALL' ? '' : value);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by job version">
                <SelectValue>
                  {(value) =>
                    value === 'ALL'
                      ? 'All job versions'
                      : (() => {
                          const version = response?.jobVersions.find((item) => item.id === value);
                          return version
                            ? `v${version.versionNo} · ${version.versionStatus.toLowerCase()}`
                            : 'Job version';
                        })()
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All job versions</SelectItem>
                {response?.jobVersions.map((version) => (
                  <SelectItem key={version.id} value={version.id}>
                    v{version.versionNo} · {version.versionStatus.toLowerCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sortMode} onValueChange={changeSort}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Sort applicants">
                <SelectValue>
                  {(value) =>
                    value === 'APPLIED_DESC'
                      ? 'Newest applications'
                      : value === 'APPLIED_ASC'
                        ? 'Oldest applications'
                        : value === 'MATCH_DESC'
                          ? 'Match score: high to low'
                          : 'Match score: low to high'
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="APPLIED_DESC">Newest applications</SelectItem>
                <SelectItem value="APPLIED_ASC">Oldest applications</SelectItem>
                <SelectItem value="MATCH_DESC">Match score: high to low</SelectItem>
                <SelectItem value="MATCH_ASC">Match score: low to high</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />
      {rankingEnabled ? (
        <Alert>
          <AlertTitle>Decision-support ranking</AlertTitle>
          <AlertDescription>
            Ranking uses compatible Hybrid V2 matching results for the selected job version.
            Candidates without a current compatible result remain visible and are placed after
            ranked candidates. Ranking never changes stages or rejects candidates.
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load applicants</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? <Skeleton className="h-80" /> : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Users />
            </EmptyMedia>
            <EmptyTitle>No applicants found</EmptyTitle>
            <EmptyDescription>
              No applications match the selected stage and job version.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <>
          <div className="grid gap-3 md:hidden">
            {items.map((item) => (
              <div key={item.id} className="rounded-lg border p-4">
                <div className="flex items-start justify-between gap-3">
                  <ApplicantIdentity item={item} />
                  <Badge variant="outline">{item.currentStage.name}</Badge>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-xs">
                  <div>
                    <div className="text-muted-foreground">Resume</div>
                    <div className="mt-1 font-medium">
                      {item.resumeVersion.resume.name} · v{item.resumeVersion.versionNo}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Applied</div>
                    <div className="mt-1 font-medium">
                      {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                        new Date(item.appliedAt),
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-md bg-muted/40 p-3">
                  <RankingSummary item={item} />
                </div>
                <Button
                  nativeButton={false}
                  size="sm"
                  variant="outline"
                  className="mt-3 w-full"
                  render={
                    <Link href={`/recruiter/companies/${companyId}/applications/${item.id}`} />
                  }
                >
                  Review applicant
                </Button>
              </div>
            ))}
          </div>
          <div className="hidden overflow-hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead>Resume</TableHead>
                  <TableHead>Applied</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead>Match</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <ApplicantIdentity item={item} />
                    </TableCell>
                    <TableCell>
                      {item.resumeVersion.resume.name} · v{item.resumeVersion.versionNo}
                    </TableCell>
                    <TableCell>
                      {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                        new Date(item.appliedAt),
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{item.currentStage.name}</Badge>
                    </TableCell>
                    <TableCell>
                      <RankingSummary item={item} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        nativeButton={false}
                        size="sm"
                        variant="ghost"
                        render={
                          <Link
                            href={`/recruiter/companies/${companyId}/applications/${item.id}`}
                          />
                        }
                      >
                        Review
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : null}
      {!loading && !error && pagination && pagination.total > 0 ? (
        <div className="flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <span>
            Showing {(pagination.page - 1) * pagination.limit + 1}-
            {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              Previous
            </Button>
            <span className="min-w-20 text-center">
              Page {pagination.page} of {Math.max(1, pagination.totalPages)}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.totalPages === 0 || pagination.page >= pagination.totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
