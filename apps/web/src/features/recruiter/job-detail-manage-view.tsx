'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  CircleStop,
  Ellipsis,
  Pause,
  RotateCcw,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@hiresense/ui/components/alert-dialog';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@hiresense/ui/components/dropdown-menu';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { JobForm, jobFormFromVersion, toJobPayload } from './job-form';
import { JobIntelligencePanel } from './job-intelligence-panel';
import type {
  CompanyMemberDetail,
  JobFormValue,
  JobIntelligenceRun,
  ManagedJobDetail,
  SkillOption,
} from './types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

type JobLifecycleAction = 'pause' | 'close' | 'reopen' | 'archive' | 'delete';
type ConfirmedJobLifecycleAction = Extract<JobLifecycleAction, 'close' | 'archive' | 'delete'>;
const JOB_MANAGE_MEMBERSHIP_ROLES = new Set(['OWNER', 'ADMIN', 'RECRUITER']);

const lifecycleActionCopy: Record<
  JobLifecycleAction,
  { label: string; successTitle: string; successDescription: string }
> = {
  pause: {
    label: 'Pause',
    successTitle: 'Job paused',
    successDescription: 'The opening is hidden from public discovery until it is reopened.',
  },
  close: {
    label: 'Close',
    successTitle: 'Job closed',
    successDescription: 'The opening is closed to new applications and can be reopened later.',
  },
  reopen: {
    label: 'Reopen',
    successTitle: 'Job reopened',
    successDescription: 'The current published version is available to candidates again.',
  },
  archive: {
    label: 'Archive',
    successTitle: 'Job archived',
    successDescription: 'The job is now read-only and can still be deleted.',
  },
  delete: {
    label: 'Delete',
    successTitle: 'Job deleted',
    successDescription: 'The job has been removed from active recruiter views.',
  },
};

export function JobDetailManageView({ companyId, jobId }: { companyId: string; jobId: string }) {
  const router = useRouter();
  const [job, setJob] = useState<ManagedJobDetail | null>(null);
  const [skills, setSkills] = useState<SkillOption[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [form, setForm] = useState<JobFormValue | null>(null);
  const [intelligence, setIntelligence] = useState<JobIntelligenceRun | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [lifecyclePending, setLifecyclePending] = useState<JobLifecycleAction | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmedJobLifecycleAction | null>(null);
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
        const [nextJob, nextSkills, company] = await Promise.all([
          apiRequest<ManagedJobDetail>(`/api/companies/${companyId}/jobs/${jobId}`),
          apiRequest<SkillOption[]>('/api/skills'),
          apiRequest<CompanyMemberDetail>(`/api/companies/${companyId}`),
        ]);
        const version = editableVersion(nextJob);
        const nextIntelligence = version
          ? await loadLatestIntelligence(companyId, jobId, version.id)
          : null;
        if (!cancelled) {
          setJob(nextJob);
          setSkills(nextSkills);
          setCanManage(JOB_MANAGE_MEMBERSHIP_ROLES.has(company.membership.role));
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

  async function runLifecycle(action: JobLifecycleAction) {
    setLifecyclePending(action);
    setError(null);
    try {
      const base = `/api/companies/${companyId}/jobs/${jobId}`;
      await apiRequest(action === 'delete' ? base : `${base}/${action}`, {
        method: action === 'delete' ? 'DELETE' : 'POST',
      });
      const copy = lifecycleActionCopy[action];
      toast.add({
        type: 'success',
        title: copy.successTitle,
        description: copy.successDescription,
      });
      setConfirmAction(null);
      if (action === 'delete') {
        router.replace(`/recruiter/companies/${companyId}/jobs`);
        return;
      }
      await reload();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : `Unable to ${lifecycleActionCopy[action].label.toLowerCase()} job.`,
      );
    } finally {
      setLifecyclePending(null);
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
  const lifecycleActions = canManage ? lifecycleActionsFor(job.status) : [];
  const canPublish =
    canManage &&
    Boolean(job.currentDraftVersion) &&
    ['DRAFT', 'PUBLISHED', 'PAUSED'].includes(job.status);
  const archived = job.status === 'ARCHIVED';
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
          <p className="mt-2 text-sm text-muted-foreground">{jobStatusDescription(job.status)}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          {canPublish ? (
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
          {lifecycleActions.length > 0 ? (
            <JobLifecycleMenu
              actions={lifecycleActions}
              pending={lifecyclePending}
              onRun={(action) => void runLifecycle(action)}
              onConfirm={setConfirmAction}
            />
          ) : null}
        </div>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Job action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {version && form && canManage && !archived ? (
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
      ) : version ? (
        <Card>
          <CardHeader>
            <CardTitle>{archived ? 'Archived job snapshot' : 'Read-only job snapshot'}</CardTitle>
            <CardDescription>
              {archived
                ? 'Archived jobs are read-only. Delete this job if it no longer needs to remain in recruiter history.'
                : 'Your company membership can view this job but cannot change job content or lifecycle state.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="font-medium">{version.title}</div>
            <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
              {version.summary ?? version.description}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Alert>
          <AlertTitle>No job version available</AlertTitle>
          <AlertDescription>This job has no editable or published version.</AlertDescription>
        </Alert>
      )}
      {job.versions.length > 0 ? <JobVersionHistory versions={job.versions} /> : null}
      <LifecycleConfirmation
        action={confirmAction}
        pending={lifecyclePending != null}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        onConfirm={(action) => void runLifecycle(action)}
      />
    </div>
  );
}

function JobLifecycleMenu({
  actions,
  pending,
  onRun,
  onConfirm,
}: {
  actions: JobLifecycleAction[];
  pending: JobLifecycleAction | null;
  onRun: (action: JobLifecycleAction) => void;
  onConfirm: (action: ConfirmedJobLifecycleAction) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" aria-label="Job actions" disabled={pending != null} />
        }
      >
        {pending ? <Spinner /> : <Ellipsis />}
        Actions
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action, index) => {
          const destructive = isConfirmedLifecycleAction(action);
          const Icon = lifecycleActionIcon(action);
          return (
            <Fragment key={action}>
              {action === 'delete' && index > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                variant={destructive ? 'destructive' : 'default'}
                onClick={() => (destructive ? onConfirm(action) : onRun(action))}
              >
                <Icon />
                {lifecycleActionCopy[action].label}
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LifecycleConfirmation({
  action,
  pending,
  onOpenChange,
  onConfirm,
}: {
  action: ConfirmedJobLifecycleAction | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (action: ConfirmedJobLifecycleAction) => void;
}) {
  if (!action) return null;
  const label = lifecycleActionCopy[action].label;
  return (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{label} this job?</AlertDialogTitle>
          <AlertDialogDescription>
            {lifecycleConfirmationDescription(action)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() => onConfirm(action)}
          >
            {pending ? <Spinner /> : null}
            Confirm {label.toLowerCase()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function JobVersionHistory({ versions }: { versions: ManagedJobDetail['versions'] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Version history</CardTitle>
        <CardDescription>
          Immutable published snapshots and recruiter-created drafts.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y p-0">
        {versions.map((version) => (
          <div
            key={version.id}
            className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{version.title}</div>
              <div className="text-xs text-muted-foreground">
                Created {formatDate(version.createdAt)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline">v{version.versionNo}</Badge>
              <Badge variant={version.versionStatus === 'PUBLISHED' ? 'secondary' : 'outline'}>
                {version.versionStatus}
              </Badge>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function lifecycleActionsFor(status: string): JobLifecycleAction[] {
  if (status === 'DRAFT') return ['archive', 'delete'];
  if (status === 'PUBLISHED') return ['pause', 'close'];
  if (status === 'PAUSED') return ['reopen', 'close'];
  if (status === 'CLOSED') return ['reopen', 'archive', 'delete'];
  if (status === 'ARCHIVED') return ['delete'];
  return [];
}

function isConfirmedLifecycleAction(
  action: JobLifecycleAction,
): action is ConfirmedJobLifecycleAction {
  return action === 'close' || action === 'archive' || action === 'delete';
}

function lifecycleActionIcon(action: JobLifecycleAction) {
  if (action === 'pause') return Pause;
  if (action === 'reopen') return RotateCcw;
  if (action === 'close') return CircleStop;
  if (action === 'archive') return Archive;
  return Trash2;
}

function lifecycleConfirmationDescription(action: ConfirmedJobLifecycleAction) {
  if (action === 'close')
    return 'Candidates can no longer discover or apply to this opening. You can reopen the current published version later.';
  if (action === 'archive')
    return 'The job becomes read-only and cannot be reopened or edited. Its version history remains available until deletion.';
  return 'This removes the job from active recruiter views. Existing version records remain associated with the deleted job for data integrity.';
}

function jobStatusDescription(status: string) {
  if (status === 'DRAFT')
    return 'Finish the draft, review optional AI suggestions, then publish explicitly.';
  if (status === 'PUBLISHED')
    return 'This opening is live. Pause or close it when candidate intake should stop.';
  if (status === 'PAUSED')
    return 'Candidate discovery is paused. Reopen the current published version or close the opening.';
  if (status === 'CLOSED')
    return 'Candidate intake is closed. Reopen, archive, or delete the job when appropriate.';
  if (status === 'ARCHIVED') return 'This job is archived and read-only.';
  return 'Manage this job and its recruiter-controlled versions.';
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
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
