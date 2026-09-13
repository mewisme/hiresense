'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  ExternalLink,
  LogIn,
  MapPin,
  Send,
  WalletCards,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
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
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import { toast } from '@hiresense/ui/components/toast';
import type { ResumeListItem } from '@/features/candidate/types';
import { ApiError, apiRequest, hasRole, useAuthSession } from '@/lib/api-client';
import type { PublicJobListItem } from './types';

function humanize(value: string) {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function salaryLabel(job: PublicJobListItem) {
  const min = job.version.salaryMin ? Number(job.version.salaryMin) : null;
  const max = job.version.salaryMax ? Number(job.version.salaryMax) : null;
  if (min == null && max == null) return null;
  const format = (value: number) =>
    new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const currency = job.version.salaryCurrency ?? 'VND';
  if (min != null && max != null) return `${format(min)}–${format(max)} ${currency}`;
  return `${min != null ? 'From' : 'Up to'} ${format(min ?? max ?? 0)} ${currency}`;
}

function dateLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(date);
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function RelatedJobCard({ job }: { job: PublicJobListItem }) {
  return (
    <Link
      href={`/jobs/${job.id}`}
      className="rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
          <BriefcaseBusiness className="size-4" />
        </div>
        <div className="min-w-0">
          <h3 className="line-clamp-1 font-medium">{job.version.title}</h3>
          <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{job.company.name}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {job.version.locations.slice(0, 1).map((item) => (
              <Badge key={item.displayName} variant="outline">
                {item.displayName}
              </Badge>
            ))}
            {job.version.workplaceType ? (
              <Badge variant="outline">{humanize(job.version.workplaceType)}</Badge>
            ) : null}
            {job.version.skills.slice(0, 2).map((skill) => (
              <Badge key={skill.skillId} variant="secondary">
                {skill.name}
              </Badge>
            ))}
          </div>
        </div>
      </div>
    </Link>
  );
}

export function JobDetailView({
  jobId,
  initialJob = null,
  initialRelated = [],
}: {
  jobId: string;
  initialJob?: PublicJobListItem | null;
  initialRelated?: PublicJobListItem[];
}) {
  const router = useRouter();
  const session = useAuthSession();
  const isCandidate = hasRole(session, 'CANDIDATE');
  const [job, setJob] = useState<PublicJobListItem | null>(initialJob);
  const [related, setRelated] = useState<PublicJobListItem[]>(initialRelated);
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [resumeVersionId, setResumeVersionId] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [loading, setLoading] = useState(!initialJob);
  const [resumesLoading, setResumesLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savedLoading, setSavedLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSaved = isCandidate && saved;
  const isSavedBusy = isCandidate && (savedLoading || saving);

  useEffect(() => {
    if (initialJob) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const nextJob = await apiRequest<PublicJobListItem>(`/api/jobs/${jobId}`);
        if (cancelled) return;
        setJob(nextJob);
        try {
          const nextRelated = await apiRequest<{ items: PublicJobListItem[] }>(
            `/api/jobs/${jobId}/related`,
          );
          if (!cancelled) setRelated(nextRelated.items);
        } catch {
          if (!cancelled) setRelated([]);
        }
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load job.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialJob, jobId]);

  useEffect(() => {
    if (!isCandidate) return;
    let cancelled = false;
    async function loadResumes() {
      setResumesLoading(true);
      try {
        const nextResumes = await apiRequest<ResumeListItem[]>('/api/resumes');
        if (cancelled) return;
        setResumes(nextResumes);
        const defaultResume =
          nextResumes.find((resume) => resume.isDefault && resume.currentVersionId) ??
          nextResumes.find((resume) => resume.currentVersionId);
        if (defaultResume?.currentVersionId) setResumeVersionId(defaultResume.currentVersionId);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load resumes.');
      } finally {
        if (!cancelled) setResumesLoading(false);
      }
    }
    void loadResumes();
    return () => {
      cancelled = true;
    };
  }, [isCandidate]);

  useEffect(() => {
    if (!isCandidate) return;
    let cancelled = false;
    async function loadSavedStatus() {
      setSavedLoading(true);
      try {
        const result = await apiRequest<{ saved: boolean }>(
          `/api/candidates/me/saved-jobs/${jobId}`,
        );
        if (!cancelled) setSaved(result.saved);
      } catch {
        if (!cancelled) setSaved(false);
      } finally {
        if (!cancelled) setSavedLoading(false);
      }
    }
    void loadSavedStatus();
    return () => {
      cancelled = true;
    };
  }, [isCandidate, jobId]);

  function requireCandidateLogin() {
    router.push(`/login?returnTo=${encodeURIComponent(`/jobs/${jobId}`)}`);
  }

  async function apply() {
    if (!isCandidate) {
      requireCandidateLogin();
      return;
    }
    if (!resumeVersionId) {
      setError('Select a resume version before applying.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const application = await apiRequest<{ id: string }>(`/api/jobs/${jobId}/applications`, {
        method: 'POST',
        body: JSON.stringify({ resumeVersionId, coverLetter: coverLetter.trim() || null }),
      });
      toast.add({
        type: 'success',
        title: 'Application submitted',
        description: 'Matching will appear after a recruiter runs the baseline analysis.',
      });
      router.push(`/candidate/applications/${application.id}`);
    } catch (applyError) {
      setError(
        applyError instanceof ApiError
          ? applyError.message
          : applyError instanceof Error
            ? applyError.message
            : 'Unable to apply.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleSaved() {
    if (!isCandidate) {
      if (!session) requireCandidateLogin();
      return;
    }
    setSaving(true);
    try {
      const result = await apiRequest<{ saved: boolean }>(
        `/api/candidates/me/saved-jobs/${jobId}`,
        {
          method: isSaved ? 'DELETE' : 'PUT',
        },
      );
      setSaved(result.saved);
      toast.add({
        type: 'success',
        title: result.saved ? 'Job saved' : 'Job removed from saved jobs',
      });
    } catch (saveError) {
      toast.add({
        type: 'error',
        title: 'Unable to update saved job',
        description: saveError instanceof Error ? saveError.message : 'Try again.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="mx-auto grid w-full max-w-[1200px] gap-6 px-4 py-8 sm:px-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[620px]" />
        <Skeleton className="h-96" />
      </div>
    );
  if (error && !job)
    return (
      <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6">
        <Alert variant="destructive">
          <AlertTitle>Unable to load job</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  if (!job)
    return (
      <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6">
        <Alert>
          <AlertTitle>Job not found</AlertTitle>
          <AlertDescription>This published job is no longer available.</AlertDescription>
        </Alert>
      </div>
    );

  const salary = salaryLabel(job);
  const deadline = dateLabel(job.version.applicationDeadline);
  const published = dateLabel(job.version.publishedAt ?? job.firstPublishedAt);
  const versionOptions = resumes.flatMap((resume) =>
    resume.currentVersion
      ? [
          {
            id: resume.currentVersion.id,
            label: `${resume.name} · v${resume.currentVersion.versionNo}`,
          },
        ]
      : [],
  );

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-7 px-4 py-7 sm:px-6 md:py-9">
      <Button nativeButton={false} variant="ghost" render={<Link href="/jobs" />}>
        <ArrowLeft />
        Back to jobs
      </Button>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <div className="rounded-xl border bg-card p-5 md:p-6">
            <Link
              href={`/companies/${job.company.id}`}
              className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {job.company.name}
            </Link>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
              {job.version.title}
            </h1>
            <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
              {salary ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <WalletCards className="size-4" />
                  <span className="font-medium text-foreground">{salary}</span>
                </div>
              ) : null}
              {job.version.locations.length ? (
                <div className="flex items-start gap-2 text-muted-foreground">
                  <MapPin className="mt-0.5 size-4 shrink-0" />
                  <span>{job.version.locations.map((item) => item.displayName).join(', ')}</span>
                </div>
              ) : null}
              {deadline ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <CalendarDays className="size-4" />
                  <span>Apply by {deadline}</span>
                </div>
              ) : null}
              {published ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <CalendarDays className="size-4" />
                  <span>Published {published}</span>
                </div>
              ) : null}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {job.version.employmentType ? (
                <Badge variant="outline">{humanize(job.version.employmentType)}</Badge>
              ) : null}
              {job.version.workplaceType ? (
                <Badge variant="outline">{humanize(job.version.workplaceType)}</Badge>
              ) : null}
              {job.version.educationMinDegree ? (
                <Badge variant="outline">{humanize(job.version.educationMinDegree)}</Badge>
              ) : null}
              {job.version.experienceMinMonths != null ? (
                <Badge variant="outline">
                  {job.version.experienceMinMonths} months minimum experience
                </Badge>
              ) : null}
            </div>
          </div>

          {job.version.summary ? (
            <DetailSection title="Overview">
              <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                {job.version.summary}
              </p>
            </DetailSection>
          ) : null}
          <DetailSection title="Job description">
            <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
              {job.version.description}
            </p>
          </DetailSection>
          {job.version.responsibilities ? (
            <DetailSection title="Responsibilities">
              <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                {job.version.responsibilities}
              </p>
            </DetailSection>
          ) : null}
          {job.version.requirements ? (
            <DetailSection title="Requirements">
              <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                {job.version.requirements}
              </p>
            </DetailSection>
          ) : null}
          {job.version.benefits ? (
            <DetailSection title="Benefits">
              <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                {job.version.benefits}
              </p>
            </DetailSection>
          ) : null}
          <DetailSection title="Skills">
            <div className="flex flex-wrap gap-2">
              {job.version.skills.length > 0 ? (
                job.version.skills.map((skill) => (
                  <Badge key={skill.skillId} variant={skill.isRequired ? 'secondary' : 'outline'}>
                    {skill.name}
                    {skill.isRequired ? ' · required' : ' · preferred'}
                  </Badge>
                ))
              ) : (
                <span className="text-sm text-muted-foreground">
                  No structured skill requirements.
                </span>
              )}
            </div>
          </DetailSection>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={(!!session && !isCandidate) || isSavedBusy}
            onClick={() => void toggleSaved()}
          >
            {isSavedBusy ? <Spinner /> : isSaved ? <BookmarkCheck /> : <Bookmark />}
            {session && !isCandidate
              ? 'Candidate account required'
              : isSaved
                ? 'Saved'
                : 'Save job'}
          </Button>
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle>Apply for this role</CardTitle>
              <CardDescription>
                {isCandidate
                  ? 'Choose the resume version you want to submit.'
                  : session
                    ? 'Applications are available from a candidate account.'
                    : 'Job details stay public. Sign in only when you are ready to apply.'}
              </CardDescription>
            </CardHeader>
            {!isCandidate ? (
              <CardContent>
                {session ? (
                  <Button className="w-full" variant="outline" disabled>
                    Candidate account required
                  </Button>
                ) : (
                  <Button className="w-full" onClick={requireCandidateLogin}>
                    <LogIn />
                    Sign in to apply
                  </Button>
                )}
              </CardContent>
            ) : resumesLoading ? (
              <CardContent>
                <Skeleton className="h-28" />
              </CardContent>
            ) : (
              <>
                <CardContent>
                  {versionOptions.length === 0 ? (
                    <Alert>
                      <AlertTitle>Resume required</AlertTitle>
                      <AlertDescription>
                        Upload a resume before applying.{' '}
                        <Link href="/candidate/resumes" className="underline underline-offset-4">
                          Manage resumes
                        </Link>
                        .
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <FieldGroup>
                      <Field>
                        <FieldLabel htmlFor="resumeVersion">Resume version</FieldLabel>
                        <Select
                          value={resumeVersionId}
                          onValueChange={(value) => {
                            if (value != null) setResumeVersionId(value);
                          }}
                        >
                          <SelectTrigger id="resumeVersion" className="w-full">
                            <SelectValue placeholder="Select a resume">
                              {(value) =>
                                versionOptions.find((option) => option.id === value)?.label ??
                                'Select a resume'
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
                        <FieldDescription>
                          This exact version will be snapshotted with the application.
                        </FieldDescription>
                      </Field>
                      <Separator />
                      <Field>
                        <FieldLabel htmlFor="coverLetter">Cover letter</FieldLabel>
                        <Textarea
                          id="coverLetter"
                          rows={5}
                          placeholder="Optional note for the recruiter"
                          value={coverLetter}
                          onChange={(event) => setCoverLetter(event.target.value)}
                        />
                      </Field>
                      {error ? (
                        <Alert variant="destructive">
                          <AlertTitle>Unable to submit</AlertTitle>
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
                          Submitting
                        </>
                      ) : (
                        <>
                          <Send />
                          Submit application
                        </>
                      )}
                    </Button>
                  </CardFooter>
                ) : null}
              </>
            )}
          </Card>

          <Card className="shadow-none">
            <CardHeader>
              <div className="flex size-9 items-center justify-center rounded-lg bg-muted">
                <Building2 className="size-4" />
              </div>
              <CardTitle>{job.company.name}</CardTitle>
              <CardDescription>
                {job.company.description ??
                  job.company.headquartersAddress ??
                  'View the public company profile and active jobs.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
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
                View company
                <ArrowLeft className="rotate-180" />
              </Button>
              {job.company.websiteUrl ? (
                <Button
                  nativeButton={false}
                  variant="ghost"
                  className="w-full"
                  render={<a href={job.company.websiteUrl} target="_blank" rel="noreferrer" />}
                >
                  Company website
                  <ExternalLink />
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </aside>
      </div>

      {related.length > 0 ? (
        <section className="border-t pt-7">
          <div className="mb-4">
            <p className="text-sm font-medium text-muted-foreground">Keep exploring</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">Related jobs</h2>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {related.map((item) => (
              <RelatedJobCard key={item.id} job={item} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
