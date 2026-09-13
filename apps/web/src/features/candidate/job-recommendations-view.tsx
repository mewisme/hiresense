'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Filter, Sparkles } from 'lucide-react';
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { Input } from '@hiresense/ui/components/input';
import { Label } from '@hiresense/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageHeader } from '@/components/page/page-header';
import type {
  CandidateJobRecommendationItem,
  CandidateJobRecommendationsResponse,
  ResumeListItem,
} from '@/features/candidate/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

type RecommendationFilters = {
  employmentType: string;
  workplaceType: string;
  location: string;
  industryId: string;
};

const EMPTY_FILTERS: RecommendationFilters = {
  employmentType: '',
  workplaceType: '',
  location: '',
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
const COMPONENT_LABELS: Record<string, string> = {
  SKILL_EXACT: 'Skills',
  SKILL_SEMANTIC: 'Semantic',
  EXPERIENCE: 'Experience',
  EDUCATION: 'Education',
};
const WARNING_LABELS: Record<string, string> = {
  SEMANTIC_UNAVAILABLE:
    'Semantic matching is temporarily unavailable; scores use structured signals only.',
  RESUME_SEMANTIC_CONTEXT_EMPTY:
    'This resume has too little structured content for semantic matching.',
  JOB_SKILLS_NOT_STRUCTURED:
    'This job has no structured skill requirements, so skill scoring is unavailable.',
  EXPERIENCE_UNKNOWN: 'Resume experience is incomplete, so the experience signal is uncertain.',
  EDUCATION_UNKNOWN: 'Resume education is incomplete, so the education signal is uncertain.',
  CANDIDATE_POOL_TRUNCATED:
    'Recommendations are ranked from the newest 200 eligible jobs. Narrow filters for a more focused set.',
  RESUME_VERSION_NOT_CURRENT:
    'The selected resume version is not the current version of that resume.',
  RESUME_PARSE_NOT_LATEST:
    'A newer resume parse exists; these recommendations use the latest successful parse.',
};

function warningLabel(code: string) {
  return WARNING_LABELS[code] ?? code.replaceAll('_', ' ').toLowerCase();
}

function scoreLabel(score: number | null) {
  return score == null ? 'Unavailable' : score.toFixed(1);
}

function monthLabel(months: number) {
  if (months < 12) return `${months} mo`;
  const years = Math.floor(months / 12);
  const remainder = months % 12;
  return remainder ? `${years}y ${remainder}mo` : `${years}y`;
}

function RecommendationCard({ item }: { item: CandidateJobRecommendationItem }) {
  const explanation = item.recommendation.explanation;
  return (
    <Card>
      <CardHeader className="gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{item.company.name}</span>
              {item.version.employmentType ? (
                <Badge variant="outline">{item.version.employmentType}</Badge>
              ) : null}
              {item.version.workplaceType ? (
                <Badge variant="outline">{item.version.workplaceType}</Badge>
              ) : null}
              {item.version.locations?.[0]?.displayName ? (
                <span>{item.version.locations[0].displayName}</span>
              ) : null}
            </div>
            <CardTitle className="text-lg">{item.version.title}</CardTitle>
            <CardDescription>{item.version.summary ?? item.version.description}</CardDescription>
          </div>
          <div className="shrink-0 sm:text-right">
            <div
              className="text-2xl font-semibold tabular-nums"
              aria-label={`Recommendation score ${scoreLabel(item.recommendation.score)}`}
            >
              {scoreLabel(item.recommendation.score)}
            </div>
            <div className="text-xs text-muted-foreground">relevance score</div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {item.recommendation.components.map((component) => (
            <div key={component.code} className="rounded-md border px-3 py-2">
              <div className="text-xs text-muted-foreground">
                {COMPONENT_LABELS[component.code] ?? component.code}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="font-medium tabular-nums">{scoreLabel(component.score)}</span>
                <Badge variant="outline">{component.status.toLowerCase()}</Badge>
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="text-sm font-medium">Why it may be relevant</div>
            {explanation.matchedRequiredSkills.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {explanation.matchedRequiredSkills.map((skill) => (
                    <Badge key={skill.name} variant="secondary">
                      {skill.name}
                    </Badge>
                  ))}
                </div>
                {explanation.matchedRequiredSkills.some((skill) => skill.evidence) ? (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    {explanation.matchedRequiredSkills.flatMap((skill) =>
                      skill.evidence
                        ? [
                            <div key={skill.name}>
                              {skill.name}: {skill.evidence}
                            </div>,
                          ]
                        : [],
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                No required skill matches were confirmed.
              </div>
            )}
            <div className="text-xs text-muted-foreground">
              Experience: {monthLabel(explanation.experience.knownMonths)} known
              {explanation.experience.requiredMinMonths != null
                ? ` · ${monthLabel(explanation.experience.requiredMinMonths)} required`
                : ' · no minimum'}
              {' · '}Education: {explanation.education.highestDegree ?? 'unknown'}
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-sm font-medium">Potential gaps</div>
            {explanation.missingRequiredSkills.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {explanation.missingRequiredSkills.map((skill) => (
                  <Badge key={skill} variant="outline">
                    {skill}
                  </Badge>
                ))}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                No required structured skill gaps were found.
              </div>
            )}
            {item.recommendation.warnings.length > 0 ? (
              <div className="text-xs text-muted-foreground">
                {item.recommendation.warnings.map(warningLabel).join(' ')}
              </div>
            ) : null}
          </div>
        </div>
        <Separator />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p className="text-xs text-muted-foreground">{item.recommendation.meaning}</p>
          <Button
            nativeButton={false}
            size="sm"
            className="w-full sm:w-auto"
            render={<Link href={`/jobs/${item.id}`} />}
          >
            Review job
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function JobRecommendationsView() {
  const router = useRouter();
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [resumeVersionId, setResumeVersionId] = useState('DEFAULT');
  const [draftFilters, setDraftFilters] = useState<RecommendationFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<RecommendationFilters>(EMPTY_FILTERS);
  const [response, setResponse] = useState<CandidateJobRecommendationsResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'CANDIDATE')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    apiRequest<ResumeListItem[]>('/api/resumes')
      .then((items) => {
        if (!cancelled) setResumes(items.filter((item) => item.currentVersion != null));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'CANDIDATE')) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page), limit: '20' });
        if (resumeVersionId !== 'DEFAULT') params.set('resumeVersionId', resumeVersionId);
        if (filters.employmentType.trim())
          params.set('employmentType', filters.employmentType.trim());
        if (filters.workplaceType.trim()) params.set('workplaceType', filters.workplaceType.trim());
        if (filters.location.trim()) params.set('location', filters.location.trim());
        if (filters.industryId) params.set('industryId', filters.industryId);
        const next = await apiRequest<CandidateJobRecommendationsResponse>(
          `/api/candidates/me/job-recommendations?${params}`,
        );
        if (!cancelled) setResponse(next);
      } catch (loadError) {
        if (!cancelled) {
          setResponse(null);
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load job recommendations.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [filters, page, resumeVersionId]);

  function applyFilters() {
    setPage(1);
    setFilters({ ...draftFilters });
  }

  function clearFilters() {
    setPage(1);
    setDraftFilters(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recommendations"
        description="Prioritize visible jobs using a known resume version, structured requirements, and semantic similarity. Recommendations are decision support, not employment predictions."
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="size-4" />
            Recommendation context
          </CardTitle>
          <CardDescription>
            Choose the resume context and optional preferences explicitly. HireSense does not infer
            location, industry, employment type, or workplace preferences from your profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 xl:grid-cols-[minmax(220px,1fr)_repeat(4,minmax(150px,0.8fr))_auto] xl:items-end">
          <div className="space-y-2">
            <Label htmlFor="recommendation-resume">Resume context</Label>
            <Select
              value={resumeVersionId}
              onValueChange={(value) => {
                if (value) {
                  setResumeVersionId(value);
                  setPage(1);
                }
              }}
            >
              <SelectTrigger id="recommendation-resume" aria-label="Recommendation resume">
                <SelectValue>
                  {(value) => {
                    if (value === 'DEFAULT') return 'Default resume';
                    const resume = resumes.find((item) => item.currentVersion?.id === value);
                    return resume
                      ? `${resume.name} · v${resume.currentVersion?.versionNo}`
                      : 'Resume';
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEFAULT">Default resume</SelectItem>
                {resumes.map((resume) =>
                  resume.currentVersion ? (
                    <SelectItem key={resume.currentVersion.id} value={resume.currentVersion.id}>
                      {resume.name} · v{resume.currentVersion.versionNo}
                      {resume.isDefault ? ' · default' : ''}
                    </SelectItem>
                  ) : null,
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="recommendation-employment">Employment type</Label>
            <Select
              value={draftFilters.employmentType || 'ALL'}
              onValueChange={(value) =>
                setDraftFilters((current) => ({
                  ...current,
                  employmentType: value === 'ALL' || !value ? '' : value,
                }))
              }
            >
              <SelectTrigger
                id="recommendation-employment"
                aria-label="Recommendation employment type"
              >
                <SelectValue>
                  {(value) => (value === 'ALL' ? 'Any employment type' : value)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Any employment type</SelectItem>
                {EMPLOYMENT_TYPES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="recommendation-workplace">Workplace type</Label>
            <Select
              value={draftFilters.workplaceType || 'ALL'}
              onValueChange={(value) =>
                setDraftFilters((current) => ({
                  ...current,
                  workplaceType: value === 'ALL' || !value ? '' : value,
                }))
              }
            >
              <SelectTrigger
                id="recommendation-workplace"
                aria-label="Recommendation workplace type"
              >
                <SelectValue>
                  {(value) => (value === 'ALL' ? 'Any workplace type' : value)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Any workplace type</SelectItem>
                {WORKPLACE_TYPES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="recommendation-location">Location</Label>
            <Input
              id="recommendation-location"
              value={draftFilters.location}
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, location: event.target.value }))
              }
              placeholder="City, region, or country"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="recommendation-industry">Industry</Label>
            <Select
              value={draftFilters.industryId || 'ALL'}
              onValueChange={(value) =>
                setDraftFilters((current) => ({
                  ...current,
                  industryId: value === 'ALL' || !value ? '' : value,
                }))
              }
            >
              <SelectTrigger id="recommendation-industry" aria-label="Recommendation industry">
                <SelectValue>
                  {(value) =>
                    value === 'ALL'
                      ? 'Any industry'
                      : (response?.filterOptions.industries.find(
                          (industry) => industry.id === value,
                        )?.name ?? 'Industry')
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Any industry</SelectItem>
                {response?.filterOptions.industries.map((industry) => (
                  <SelectItem key={industry.id} value={industry.id}>
                    {industry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button onClick={applyFilters}>Update</Button>
            <Button variant="outline" onClick={clearFilters}>
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load recommendations</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              nativeButton={false}
              size="sm"
              variant="outline"
              render={<Link href="/candidate/resumes" />}
            >
              Manage resumes
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {response?.source.stale ? (
        <Alert>
          <AlertTitle>Resume source may be stale</AlertTitle>
          <AlertDescription>
            {response.source.staleWarnings.map(warningLabel).join(' ')}
          </AlertDescription>
        </Alert>
      ) : null}
      {response?.warnings.length ? (
        <Alert>
          <AlertTitle>Recommendation limitations</AlertTitle>
          <AlertDescription>{response.warnings.map(warningLabel).join(' ')}</AlertDescription>
        </Alert>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      ) : null}
      {!loading && !error && response ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-md bg-muted">
                <Sparkles className="size-4" />
              </div>
              <div>
                <div className="font-medium">
                  {response.source.resume.name} · v{response.source.resumeVersion.versionNo}
                </div>
                <div className="text-xs text-muted-foreground">
                  {response.source.resumeParseRun.pipeline.code}{' '}
                  {response.source.resumeParseRun.pipeline.semanticVersion}
                  {' · '}
                  {response.source.embeddingProfile
                    ? `${response.source.embeddingProfile.model} · ${response.source.embeddingProfile.outputDimension}d`
                    : 'structured signals only'}
                </div>
              </div>
            </div>
            <div className="text-sm text-muted-foreground">
              {response.pool.rankedTotal} ranked of {response.pool.eligibleTotal} eligible jobs
            </div>
          </div>

          {response.items.length === 0 ? (
            <Empty className="min-h-72 border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BriefcaseBusiness />
                </EmptyMedia>
                <EmptyTitle>No recommendations found</EmptyTitle>
                <EmptyDescription>
                  No visible, unapplied jobs match the current resume context and explicit filters.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="space-y-4">
              {response.items.map((item) => (
                <RecommendationCard key={item.version.id} item={item} />
              ))}
            </div>
          )}

          {response.pagination.total > 0 ? (
            <div className="flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span>
                Showing {(response.pagination.page - 1) * response.pagination.limit + 1}-
                {Math.min(
                  response.pagination.page * response.pagination.limit,
                  response.pagination.total,
                )}{' '}
                of {response.pagination.total}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={response.pagination.page <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  Previous
                </Button>
                <span>
                  Page {response.pagination.page} of {Math.max(1, response.pagination.totalPages)}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={response.pagination.page >= response.pagination.totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
