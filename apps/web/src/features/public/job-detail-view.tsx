'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CvJobInsightsView } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  CalendarDays,
  ExternalLink,
  LogIn,
  MapPin,
  Send,
  WalletCards,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { ItemGroup } from '@hiresense/ui/components/item';
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import { toast } from '@hiresense/ui/components/toast';
import { PageEmptyState } from '@/components/page/page-empty-state';
import type { ResumeListItem } from '@/features/candidate/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import {
  ApiError,
  apiRequest,
  getUserFacingError,
  hasWorkspaceAccess,
  useAuthSession,
} from '@/lib/api-client';
import { sanitizeExternalUrl } from '@/lib/safe-url';
import { CompanyLogo } from './company-logo';
import { CvJobInsightsPanel } from '@/features/matching/cv-job-insights-panel';
import { useCvJobInsights } from '@/features/matching/use-cv-job-insights';
import { JobDetailSections, JobSectionNav, RelatedJobItem } from './job-detail-sections';
import type { PublicJobListItem } from './types';

const EMPTY_RELATED_JOBS: PublicJobListItem[] = [];

const SENIORITY_LEVELS = ['INTERN', 'ENTRY', 'STAFF', 'TEAM_LEAD', 'MANAGER', 'DIRECTOR'] as const;
const GENDERS = ['MALE', 'FEMALE'] as const;

function isSeniorityLevel(value: string | null): value is (typeof SENIORITY_LEVELS)[number] {
  return SENIORITY_LEVELS.some((level) => level === value);
}

function isGender(value: string | null): value is (typeof GENDERS)[number] {
  return GENDERS.some((gender) => gender === value);
}

type ProfileState = {
  status: 'loading' | 'ready' | 'missing' | 'error';
  error?: string;
};

// All authentication-dependent apply state lives here. The parent keys this panel
// by user + job + candidate access, so switching scope remounts with fresh state.
function JobApplyPanel({
  jobId,
  isCandidate,
  signedIn,
}: {
  jobId: string;
  isCandidate: boolean;
  signedIn: boolean;
}) {
  const t = useTranslations('public.jobDetail');
  const candidateT = useTranslations('candidate');
  const commonT = useTranslations('common');
  const insightsT = useTranslations('matching.insights');
  const router = useRouter();
  const mounted = useRef(true);
  const [profile, setProfile] = useState<ProfileState>({ status: 'loading' });
  const [resumes, setResumes] = useState<ResumeListItem[] | null>(null);
  const [resumeVersionId, setResumeVersionId] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [resumesError, setResumesError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profileStatus = profile.status;
  const profileReady = isCandidate && profileStatus === 'ready';
  const resumesLoading = profileReady && resumes === null && resumesError === null;
  const savedLoading = profileReady && saved === null && savedError === null;
  const isSaved = profileReady && saved === true;
  const isSavedBusy = profileReady && (savedLoading || saving);
  // The preview is keyed by the selected CV: switching CV drops the old summary at once and any
  // late reply for the previous CV is ignored. Only the button POSTs; reading never starts work.
  const insights = useCvJobInsights<CvJobInsightsView>({
    readPath:
      profileReady && resumeVersionId
        ? `/api/candidates/me/jobs/${jobId}/fit?resumeVersionId=${encodeURIComponent(resumeVersionId)}`
        : null,
    requestPath: `/api/candidates/me/jobs/${jobId}/fit`,
    requestBody: { resumeVersionId },
    realtimeKey: `job-fit:${jobId}`,
    realtimeTopics: ['me'],
    readError: insightsT('loadError'),
    requestError: insightsT('requestError'),
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isCandidate) return;
    let cancelled = false;

    async function loadResumes() {
      try {
        const nextResumes = await apiRequest<ResumeListItem[]>('/api/resumes');
        if (cancelled) return;
        setResumes(nextResumes);
        const defaultResume =
          nextResumes.find((resume) => resume.isDefault && resume.currentVersionId) ??
          nextResumes.find((resume) => resume.currentVersionId);
        setResumeVersionId(defaultResume?.currentVersionId ?? '');
      } catch (loadError) {
        if (!cancelled) setResumesError(getUserFacingError(loadError, t('unableLoadResumes')));
      }
    }

    async function loadSavedStatus() {
      try {
        const result = await apiRequest<{ saved: boolean }>(
          `/api/candidates/me/saved-jobs/${jobId}`,
        );
        if (!cancelled) setSaved(result.saved);
      } catch (loadError) {
        if (!cancelled) setSavedError(getUserFacingError(loadError, t('unableSaveJob')));
      }
    }

    async function loadCandidateActions() {
      try {
        await apiRequest('/api/candidates/me');
      } catch (loadError) {
        if (!cancelled) {
          setProfile(
            loadError instanceof ApiError && loadError.status === 404
              ? { status: 'missing' }
              : {
                  status: 'error',
                  error: getUserFacingError(
                    loadError,
                    candidateT('businessProfileUnavailableDescription'),
                  ),
                },
          );
        }
        return;
      }
      if (cancelled) return;
      setProfile({ status: 'ready' });
      await Promise.all([loadResumes(), loadSavedStatus()]);
    }

    void loadCandidateActions();
    return () => {
      cancelled = true;
    };
  }, [isCandidate, jobId, t, candidateT]);

  function requireCandidateLogin() {
    router.push(`/login?returnTo=${encodeURIComponent(`/jobs/${jobId}`)}`);
  }

  async function apply() {
    if (!isCandidate) {
      requireCandidateLogin();
      return;
    }
    if (!profileReady || resumesLoading || resumesError || submitting) return;
    if (!resumeVersionId) {
      setError(t('selectResumeError'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const application = await apiRequest<{ id: string }>(`/api/jobs/${jobId}/applications`, {
        method: 'POST',
        body: JSON.stringify({ resumeVersionId, coverLetter: coverLetter.trim() || null }),
      });
      if (!mounted.current) return;
      toast.add({
        type: 'success',
        title: t('applicationSubmitted'),
        description: t('applicationSubmittedDesc'),
      });
      router.push(`/candidate/applications/${application.id}`);
    } catch (applyError) {
      if (!mounted.current) return;
      setError(getUserFacingError(applyError, t('unableApply')));
      setSubmitting(false);
    }
  }

  async function toggleSaved() {
    if (!isCandidate) {
      if (!signedIn) requireCandidateLogin();
      return;
    }
    if (!profileReady || saved === null || savedLoading || saving) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ saved: boolean }>(
        `/api/candidates/me/saved-jobs/${jobId}`,
        {
          method: isSaved ? 'DELETE' : 'PUT',
        },
      );
      if (!mounted.current) return;
      setSaved(result.saved);
      toast.add({
        type: 'success',
        title: result.saved ? t('jobSavedSuccess') : t('jobRemovedSuccess'),
      });
    } catch (saveError) {
      if (!mounted.current) return;
      toast.add({
        type: 'error',
        title: t('unableSaveJob'),
        description: getUserFacingError(saveError, t('tryAgain')),
      });
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const versionOptions = (resumes ?? []).flatMap((resume) =>
    resume.currentVersion
      ? [
          {
            id: resume.currentVersion.id,
            label: `${resume.name} · v${resume.currentVersion.versionNo}`,
          },
        ]
      : [],
  );

  if (isCandidate && !profileReady) {
    return (
      <Card>
        {profileStatus === 'loading' ? (
          <CardContent className="flex flex-col gap-3" role="status">
            <p className="text-sm text-muted-foreground">{commonT('loading')}</p>
            <Skeleton className="h-28" />
          </CardContent>
        ) : (
          <>
            <CardHeader>
              <CardTitle>
                {candidateT(
                  profileStatus === 'missing'
                    ? 'businessProfileRequiredTitle'
                    : 'businessProfileUnavailableTitle',
                )}
              </CardTitle>
              <CardDescription>
                {profileStatus === 'missing'
                  ? candidateT('businessProfileRequiredDescription')
                  : (profile.error ?? candidateT('businessProfileUnavailableDescription'))}
              </CardDescription>
            </CardHeader>
            {profileStatus === 'missing' ? (
              <CardFooter>
                <Button nativeButton={false} render={<Link href="/candidate/profile" />}>
                  {candidateT('profileCreate')}
                </Button>
              </CardFooter>
            ) : null}
          </>
        )}
      </Card>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={(signedIn && !isCandidate) || isSavedBusy || (isCandidate && saved === null)}
        onClick={() => void toggleSaved()}
      >
        {isSavedBusy ? (
          <Spinner />
        ) : isSaved ? (
          <BookmarkCheck className="fill-highlight text-highlight-text" />
        ) : (
          <Bookmark />
        )}
        {signedIn && !isCandidate
          ? t('candidateRequired')
          : isCandidate && savedLoading
            ? commonT('loading')
            : isCandidate && saved === null
              ? t('unableSaveJob')
              : isSaved
                ? t('saved')
                : t('saveJob')}
      </Button>
      {savedError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('unableSaveJob')}</AlertTitle>
          <AlertDescription>{savedError}</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{t('applyTitle')}</CardTitle>
          <CardDescription>
            {isCandidate
              ? t('applyCandidateDesc')
              : signedIn
                ? t('applySessionDesc')
                : t('applyPublicDesc')}
          </CardDescription>
        </CardHeader>
        {!isCandidate ? (
          <CardContent>
            {signedIn ? (
              <Button className="w-full" variant="outline" disabled>
                {t('candidateRequired')}
              </Button>
            ) : (
              <Button className="w-full" onClick={requireCandidateLogin}>
                <LogIn />
                {t('signInToApply')}
              </Button>
            )}
          </CardContent>
        ) : resumesLoading ? (
          <CardContent>
            <Skeleton className="h-28" />
          </CardContent>
        ) : resumesError ? (
          <CardContent>
            <Alert variant="destructive">
              <AlertTitle>{t('unableLoadResumes')}</AlertTitle>
              <AlertDescription>{resumesError}</AlertDescription>
            </Alert>
          </CardContent>
        ) : (
          <>
            <CardContent>
              {versionOptions.length === 0 ? (
                <Alert>
                  <AlertTitle>{t('resumeRequired')}</AlertTitle>
                  <AlertDescription>
                    {t('uploadResumePrompt')}{' '}
                    <Link href="/candidate/resumes" className="underline underline-offset-4">
                      {t('manageResumes')}
                    </Link>
                    .
                  </AlertDescription>
                </Alert>
              ) : (
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="resumeVersion">{t('resumeVersion')}</FieldLabel>
                    <Select
                      value={resumeVersionId}
                      onValueChange={(value) => {
                        if (value != null) setResumeVersionId(value);
                      }}
                    >
                      <SelectTrigger id="resumeVersion" className="w-full">
                        <SelectValue placeholder={t('selectResume')}>
                          {(value) =>
                            versionOptions.find((option) => option.id === value)?.label ??
                            t('selectResume')
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {versionOptions.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>{t('resumeVersionDesc')}</FieldDescription>
                    <CvJobInsightsPanel
                      embedded
                      audience="candidate"
                      context="preview"
                      view={insights.view}
                      loading={insights.loading}
                      loadError={insights.loadError ?? insights.requestError}
                      onReload={insights.loadError ? insights.reload : undefined}
                      onRequest={() => void insights.request()}
                      requesting={insights.requesting}
                    />
                  </Field>
                  <Separator />
                  <Field>
                    <FieldLabel htmlFor="coverLetter">{t('coverLetter')}</FieldLabel>
                    <Textarea
                      id="coverLetter"
                      rows={5}
                      placeholder={t('coverLetterPlaceholder')}
                      value={coverLetter}
                      onChange={(event) => setCoverLetter(event.target.value)}
                    />
                  </Field>
                  {error ? (
                    <Alert variant="destructive">
                      <AlertTitle>{t('unableSubmit')}</AlertTitle>
                      <AlertDescription>{error}</AlertDescription>
                    </Alert>
                  ) : null}
                </FieldGroup>
              )}
            </CardContent>
            {versionOptions.length > 0 ? (
              <CardFooter className="border-t">
                <Button
                  type="button"
                  className="w-full"
                  disabled={submitting}
                  onClick={() => void apply()}
                >
                  {submitting ? (
                    <>
                      <Spinner />
                      {t('submitting')}
                    </>
                  ) : (
                    <>
                      <Send />
                      {t('submitApplication')}
                    </>
                  )}
                </Button>
              </CardFooter>
            ) : null}
          </>
        )}
      </Card>
    </>
  );
}

type FetchedJob = {
  jobId: string;
  job: PublicJobListItem | null;
  related: PublicJobListItem[];
  error: string | null;
};

export function JobDetailView({
  jobId,
  initialJob = null,
  initialRelated = EMPTY_RELATED_JOBS,
}: {
  jobId: string;
  initialJob?: PublicJobListItem | null;
  initialRelated?: PublicJobListItem[];
}) {
  const t = useTranslations('public.jobDetail');
  const tCommon = useTranslations('common');
  const [attempt, setAttempt] = useState(0);
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const session = useAuthSession();
  const isCandidate = hasWorkspaceAccess(session, 'candidate');
  const applyScope = `${session?.user.id ?? ''}:${jobId}:${isCandidate ? 'candidate' : 'other'}`;
  const [fetched, setFetched] = useState<FetchedJob | null>(null);
  const activeFetch = fetched?.jobId === jobId ? fetched : null;
  const job = initialJob ?? activeFetch?.job ?? null;
  const related = initialJob ? initialRelated : (activeFetch?.related ?? EMPTY_RELATED_JOBS);
  const loading = !initialJob && activeFetch === null;
  const jobError = initialJob ? null : (activeFetch?.error ?? null);

  useEffect(() => {
    if (initialJob) return;
    let cancelled = false;
    async function load() {
      try {
        const nextJob = await apiRequest<PublicJobListItem>(`/api/jobs/${jobId}`);
        if (cancelled) return;
        let nextRelated: PublicJobListItem[] = EMPTY_RELATED_JOBS;
        try {
          nextRelated = (
            await apiRequest<{ items: PublicJobListItem[] }>(`/api/jobs/${jobId}/related`)
          ).items;
        } catch {
          nextRelated = EMPTY_RELATED_JOBS;
        }
        if (!cancelled) setFetched({ jobId, job: nextJob, related: nextRelated, error: null });
      } catch (loadError) {
        if (!cancelled)
          setFetched({
            jobId,
            job: null,
            related: EMPTY_RELATED_JOBS,
            error: getUserFacingError(loadError, t('unableLoadJob')),
          });
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt, initialJob, jobId, t]);

  if (loading)
    return (
      <div className="layout-container grid gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[620px]" />
        <Skeleton className="h-96" />
      </div>
    );
  if (jobError && !job)
    return (
      <div className="layout-container px-4 py-8 sm:px-6">
        <PageEmptyState title={t('unableLoadJob')} description={jobError}>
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
  if (!job)
    return (
      <div className="layout-container px-4 py-8 sm:px-6">
        <PageEmptyState title={t('jobNotFound')} description={t('jobNotFoundDesc')} />
      </div>
    );

  const salary = format.salaryRange(
    job.version.salaryMin ? Number(job.version.salaryMin) : null,
    job.version.salaryMax ? Number(job.version.salaryMax) : null,
    job.version.salaryCurrency ?? 'VND',
  );
  const deadline = format.dateOrNull(job.version.applicationDeadline);
  const published = format.dateOrNull(job.version.publishedAt ?? job.firstPublishedAt);
  const websiteHref = sanitizeExternalUrl(job.company.websiteUrl);
  const seniority = isSeniorityLevel(job.version.seniorityLevel)
    ? t(`seniority.${job.version.seniorityLevel}`)
    : job.version.seniorityLabel;
  const genderLabel = isGender(job.version.genderRequirement)
    ? t(`gender.${job.version.genderRequirement}`)
    : null;

  return (
    <div className="layout-container flex flex-col gap-7 px-4 py-7 sm:px-6 md:py-9">
      <Button
        nativeButton={false}
        variant="ghost"
        className="self-start"
        render={<Link href="/jobs" />}
      >
        <ArrowLeft />
        {t('backToJobs')}
      </Button>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader>
            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  href={`/companies/${job.company.id}`}
                  className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {job.company.name}
                </Link>
                <h1 className="text-display break-words text-3xl sm:text-4xl">
                  {job.version.title}
                </h1>
              </div>
              <div className="flex flex-col gap-3 text-sm">
                {salary || job.version.salaryNegotiable ? (
                  <div className="flex items-center gap-2.5 text-lg font-medium tabular-nums text-primary">
                    <WalletCards className="size-5 shrink-0" />
                    <span className="min-w-0 break-words">{salary ?? t('salaryNegotiable')}</span>
                  </div>
                ) : null}
                {job.version.locations.length ? (
                  <div className="flex items-start gap-2.5 text-foreground/80">
                    <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <ul className="flex min-w-0 flex-col gap-1 leading-6">
                      {job.version.locations.map((item, index) => (
                        <li key={`${index}:${item.displayName}`} className="break-words">
                          {item.addressText ?? item.displayName}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {deadline || published ? (
                  <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-muted-foreground">
                    {deadline ? (
                      <span className="flex items-center gap-2">
                        <CalendarDays className="size-4 shrink-0" />
                        {t('applyBy', { date: deadline ?? '' })}
                      </span>
                    ) : null}
                    {published ? (
                      <span className="flex items-center gap-2">
                        <CalendarDays className="size-4 shrink-0" />
                        {t('publishedDate', { date: published ?? '' })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {job.version.employmentType ? (
                  <Badge variant="outline">
                    {labels.employmentType(job.version.employmentType)}
                  </Badge>
                ) : null}
                {job.version.workplaceType ? (
                  <Badge variant="outline">{labels.workplaceType(job.version.workplaceType)}</Badge>
                ) : null}
                {job.version.educationMinDegree ? (
                  <Badge variant="outline">
                    {labels.educationDegree(job.version.educationMinDegree)}
                  </Badge>
                ) : null}
                {job.version.experienceMinMonths != null ? (
                  <Badge variant="outline">
                    {t('minExperienceMonths', { months: job.version.experienceMinMonths ?? 0 })}
                  </Badge>
                ) : null}
                {seniority ? <Badge variant="outline">{seniority}</Badge> : null}
                {job.version.openings != null ? (
                  <Badge variant="outline">{t('openings', { count: job.version.openings })}</Badge>
                ) : null}
                {genderLabel ? (
                  <Badge variant="outline">{t('genderRequired', { gender: genderLabel })}</Badge>
                ) : null}
                {job.version.ageMin != null && job.version.ageMax != null ? (
                  <Badge variant="outline">
                    {t('ageRange', { min: job.version.ageMin, max: job.version.ageMax })}
                  </Badge>
                ) : null}
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <Separator />
            <JobDetailSections job={job} />
          </CardContent>
        </Card>

        <aside className="flex min-w-0 flex-col gap-4 lg:self-stretch">
          <JobApplyPanel
            key={applyScope}
            jobId={jobId}
            isCandidate={isCandidate}
            signedIn={!!session}
          />

          <Card>
            <CardHeader className="flex-row items-center gap-3">
              <CompanyLogo
                logoUrl={job.company.logoUrl}
                name={job.company.name}
                className="size-10 shrink-0"
              />
              <CardTitle className="min-w-0">{job.company.name}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {job.company.headquartersAddress ? (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 size-4 shrink-0" />
                  {job.company.headquartersAddress}
                </p>
              ) : null}
              <Button
                nativeButton={false}
                variant="outline"
                className="w-full"
                render={<Link href={`/companies/${job.company.id}`} />}
              >
                {t('viewCompany')}
                <ArrowLeft className="rotate-180" />
              </Button>
              {websiteHref ? (
                <Button
                  nativeButton={false}
                  variant="ghost"
                  className="w-full"
                  render={<a href={websiteHref} target="_blank" rel="noreferrer noopener" />}
                >
                  {t('companyWebsite')}
                  <ExternalLink />
                </Button>
              ) : null}
            </CardContent>
          </Card>
          <div className="lg:sticky lg:top-20">
            <JobSectionNav job={job} />
          </div>
        </aside>
      </div>

      {related.length > 0 ? (
        <section className="flex flex-col gap-4 border-t pt-7">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground">{t('keepExploring')}</p>
            <h2 className="text-display text-2xl">{t('relatedJobs')}</h2>
          </div>
          <ItemGroup className="grid gap-3 md:grid-cols-2">
            {related.map((item) => (
              <RelatedJobItem key={item.id} job={item} />
            ))}
          </ItemGroup>
        </section>
      ) : null}
    </div>
  );
}
