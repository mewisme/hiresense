'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowLeft, Send, Users } from 'lucide-react';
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
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { JobForm, jobFormFromVersion, toJobPayload } from './job-form';
import { JobIntelligencePanel } from './job-intelligence-panel';
import type { JobFormValue, JobIntelligenceRun, ManagedJobDetail, SkillOption } from './types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

export function JobDetailManageView({ companyId, jobId }: { companyId: string; jobId: string }) {
  const router = useRouter();
  const [job, setJob] = useState<ManagedJobDetail | null>(null);
  const [skills, setSkills] = useState<SkillOption[]>([]);
  const [form, setForm] = useState<JobFormValue | null>(null);
  const [intelligence, setIntelligence] = useState<JobIntelligenceRun | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const [nextJob, nextSkills] = await Promise.all([
          apiRequest<ManagedJobDetail>(`/api/companies/${companyId}/jobs/${jobId}`),
          apiRequest<SkillOption[]>('/api/skills'),
        ]);
        const version = editableVersion(nextJob);
        const nextIntelligence = version
          ? await loadLatestIntelligence(companyId, jobId, version.id)
          : null;
        if (!cancelled) {
          setJob(nextJob);
          setSkills(nextSkills);
          setForm(version ? jobFormFromVersion(version) : null);
          setIntelligence(nextIntelligence);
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
  }, [companyId, jobId, router]);

  useEffect(() => {
    if (!intelligence || !['PENDING', 'PROCESSING'].includes(intelligence.status)) return;
    const version = job ? editableVersion(job) : null;
    if (!version) return;
    const timer = setInterval(
      () =>
        void loadLatestIntelligence(companyId, jobId, version.id)
          .then(setIntelligence)
          .catch(() => undefined),
      2000,
    );
    return () => clearInterval(timer);
  }, [companyId, intelligence, job, jobId]);

  async function reload() {
    const nextJob = await apiRequest<ManagedJobDetail>(`/api/companies/${companyId}/jobs/${jobId}`);
    const version = editableVersion(nextJob);
    const nextIntelligence = version
      ? await loadLatestIntelligence(companyId, jobId, version.id)
      : null;
    setJob(nextJob);
    setForm(version ? jobFormFromVersion(version) : null);
    setIntelligence(nextIntelligence);
    setDirty(false);
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/companies/${companyId}/jobs/${jobId}`, {
        method: 'PATCH',
        body: JSON.stringify(toJobPayload(form)),
      });
      await reload();
      toast.add({
        type: 'success',
        title: 'Draft saved',
        description:
          'Recruiter-confirmed values are now stored in the normal JobVersion lifecycle.',
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save draft.');
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    if (dirty) {
      setError('Save draft changes before publishing.');
      return;
    }
    setPublishing(true);
    setError(null);
    try {
      await apiRequest(`/api/companies/${companyId}/jobs/${jobId}/publish`, { method: 'POST' });
      await reload();
      toast.add({
        type: 'success',
        title: 'Job published',
        description: 'Candidates can now discover and apply to this opening.',
      });
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : 'Unable to publish job.');
    } finally {
      setPublishing(false);
    }
  }

  async function analyze(force: boolean) {
    const version = job ? editableVersion(job) : null;
    if (!version || dirty) return;
    setAnalyzing(true);
    setError(null);
    try {
      const result = await apiRequest<JobIntelligenceRun>(
        intelligenceUrl(companyId, jobId, version.id, force ? 'rerun' : null),
        { method: 'POST' },
      );
      setIntelligence(result);
      toast.add({
        type: 'success',
        title: result.reused ? 'Existing analysis reused' : 'Job Intelligence queued',
        description:
          result.status === 'SUCCEEDED'
            ? 'Review evidence and explicitly apply any structured suggestions you want to keep.'
            : 'Analysis is running in the background and this view will update automatically.',
      });
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : 'Unable to analyze job.');
      try {
        setIntelligence(await loadLatestIntelligence(companyId, jobId, version.id));
      } catch {
        // Keep the primary analysis error visible.
      }
    } finally {
      setAnalyzing(false);
    }
  }

  function applySuggestions() {
    if (!form || !intelligence?.output) return;
    const output = intelligence.output;
    const selected = new Map(form.skills.map((item) => [item.skillId, item] as const));
    for (const suggestion of output.skills) {
      const existing = selected.get(suggestion.skillId);
      selected.set(suggestion.skillId, {
        skillId: suggestion.skillId,
        isRequired:
          suggestion.priority === 'UNSPECIFIED'
            ? (existing?.isRequired ?? false)
            : suggestion.priority === 'REQUIRED',
      });
    }
    setForm({
      ...form,
      skills: [...selected.values()],
      experienceMinMonths: output.experience
        ? String(output.experience.minMonths)
        : form.experienceMinMonths,
      experienceMaxMonths: output.experience
        ? output.experience.maxMonths == null
          ? ''
          : String(output.experience.maxMonths)
        : form.experienceMaxMonths,
      educationMinDegree: output.education?.minimumDegree ?? form.educationMinDegree,
    });
    setDirty(true);
    toast.add({
      type: 'success',
      title: 'Suggestions staged',
      description: 'Nothing has been persisted yet. Review the form and save the draft when ready.',
    });
  }

  if (loading)
    return (
      <div className="space-y-6">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96" />
      </div>
    );
  if (error && !job)
    return (
      <Alert variant="destructive">
        <AlertTitle>Unable to load job</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!job)
    return (
      <Alert>
        <AlertTitle>Job not found</AlertTitle>
        <AlertDescription>The requested job is unavailable.</AlertDescription>
      </Alert>
    );

  const version = editableVersion(job);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <Button
        nativeButton={false}
        variant="ghost"
        render={<Link href={`/recruiter/companies/${companyId}/jobs`} />}
      >
        <ArrowLeft />
        Back to jobs
      </Button>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">
              {form?.title || version?.title || job.slug}
            </h1>
            <Badge variant="outline">{job.status}</Badge>
            {version ? (
              <Badge variant="secondary">
                {version.versionStatus} v{version.versionNo}
              </Badge>
            ) : null}
            {dirty ? <Badge variant="outline">Unsaved changes</Badge> : null}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Edit the current recruiter-controlled version, review optional AI suggestions, then
            publish explicitly.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          {job.currentDraftVersion ? (
            <Button disabled={publishing || saving || dirty} onClick={() => void publish()}>
              {publishing ? (
                <>
                  <Spinner />
                  Publishing
                </>
              ) : (
                <>
                  <Send />
                  Publish draft
                </>
              )}
            </Button>
          ) : null}
          {job.currentPublishedVersion ? (
            <Button
              nativeButton={false}
              variant="outline"
              render={
                <Link href={`/recruiter/companies/${companyId}/jobs/${jobId}/applications`} />
              }
            >
              <Users />
              View applicants
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Job action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {version && form ? (
        <>
          <JobIntelligencePanel
            run={intelligence}
            analyzing={analyzing}
            dirty={dirty}
            onAnalyze={() => void analyze(false)}
            onRerun={() => void analyze(true)}
            onApply={applySuggestions}
          />
          <JobForm
            value={form}
            onChange={(next) => {
              setForm(next);
              setDirty(true);
            }}
            skills={skills}
            saving={saving}
            submitLabel={
              job.currentDraftVersion ? 'Save draft' : 'Create draft from published version'
            }
            onSubmit={() => void save()}
          />
          {job.currentDraftVersion && job.currentPublishedVersion ? (
            <Card>
              <CardHeader>
                <CardTitle>Current published snapshot</CardTitle>
                <CardDescription>
                  Immutable v{job.currentPublishedVersion.versionNo}; draft edits above do not
                  change this snapshot until publish.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="text-sm font-medium">{job.currentPublishedVersion.title}</div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                  {job.currentPublishedVersion.summary ?? job.currentPublishedVersion.description}
                </p>
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : (
        <Alert>
          <AlertTitle>No job version available</AlertTitle>
          <AlertDescription>This job has no editable or published version.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function editableVersion(job: ManagedJobDetail) {
  return job.currentDraftVersion ?? job.currentPublishedVersion;
}

function intelligenceUrl(
  companyId: string,
  jobId: string,
  versionId: string,
  action: 'latest' | 'rerun' | null,
) {
  const base = `/api/companies/${companyId}/jobs/${jobId}/versions/${versionId}/intelligence-runs`;
  return action ? `${base}/${action}` : base;
}

async function loadLatestIntelligence(companyId: string, jobId: string, versionId: string) {
  const response = await apiRequest<{ run: JobIntelligenceRun | null }>(
    intelligenceUrl(companyId, jobId, versionId, 'latest'),
  );
  return response.run;
}
