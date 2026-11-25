'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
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
import { Badge } from '@/components/reui/badge';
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
import { PageEmptyState } from '@/components/page/page-empty-state';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FrameTitle,
  FramePanel,
} from '@/components/reui/frame';
import { JobForm, jobFormFromVersion, toJobPayload } from './job-form';
import { JobIntelligencePanel } from './job-intelligence-panel';
import type {
  CompanyAccessDetail,
  JobFormValue,
  JobIntelligenceRun,
  ManagedJobDetail,
  SkillOption,
} from './types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { translateProcessingError } from '@/i18n/error-registry';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

type JobLifecycleAction = 'pause' | 'close' | 'reopen' | 'archive' | 'delete';
type ConfirmedJobLifecycleAction = Extract<JobLifecycleAction, 'close' | 'archive' | 'delete'>;

const lifecycleActionLabels = {
  pause: 'pause',
  close: 'close',
  reopen: 'reopen',
  archive: 'archive',
  delete: 'delete',
} as const satisfies Record<JobLifecycleAction, string>;
const lifecycleActionSuccessTitles = {
  pause: 'jobPausedTitle',
  close: 'jobClosedTitle',
  reopen: 'jobReopenedTitle',
  archive: 'jobArchivedTitle',
  delete: 'jobDeletedTitle',
} as const satisfies Record<JobLifecycleAction, string>;
const lifecycleActionSuccessDescriptions = {
  pause: 'jobPausedDescription',
  close: 'jobClosedDescription',
  reopen: 'jobReopenedDescription',
  archive: 'jobArchivedDescription',
  delete: 'jobDeletedDescription',
} as const satisfies Record<JobLifecycleAction, string>;

export function JobDetailManageView({ companyId, jobId }: { companyId: string; jobId: string }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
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
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          return;
        }
        const [nextJob, nextSkills, company] = await Promise.all([
          apiRequest<ManagedJobDetail>(`/api/companies/${companyId}/jobs/${jobId}`),
          apiRequest<SkillOption[]>('/api/skills'),
          apiRequest<CompanyAccessDetail>(`/api/companies/${companyId}`),
        ]);
        const version = editableVersion(nextJob);
        const nextIntelligence =
          version && company.permissions.canManageJobs
            ? await loadLatestIntelligence(companyId, jobId, version.id)
            : null;
        if (!cancelled) {
          setJob(nextJob);
          setSkills(nextSkills);
          setCanManage(company.permissions.canManageJobs);
          setForm(version ? jobFormFromVersion(version) : null);
          setIntelligence(nextIntelligence);
        }
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('jobLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, jobId, router, t, attempt]);

  const intelligenceVersionId = job ? editableVersion(job)?.id : undefined;
  useRealtimeInvalidation({
    key: `job-intelligence:${companyId}:${jobId}`,
    topics: [`job:${jobId}`],
    resources: ['job-intelligence'],
    entityId: jobId,
    mode: 'active-run',
    active: !!intelligence && ['PENDING', 'PROCESSING'].includes(intelligence.status),
    enabled: canManage && !!intelligenceVersionId,
    // Silent snapshot of the latest run only: never call reload(), which resets the form draft.
    refresh: async (signal) => {
      if (!intelligenceVersionId) return;
      const run = await loadLatestIntelligence(companyId, jobId, intelligenceVersionId, signal);
      if (!signal.aborted) setIntelligence(run);
    },
  });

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
        title: t('draftSavedTitle'),
        description: t('draftSavedDescription'),
      });
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('draftSaveError')));
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    if (dirty) {
      setError(t('saveBeforePublishing'));
      return;
    }
    setPublishing(true);
    setError(null);
    try {
      await apiRequest(`/api/companies/${companyId}/jobs/${jobId}/publish`, { method: 'POST' });
      await reload();
      toast.add({
        type: 'success',
        title: t('jobPublishedTitle'),
        description: t('jobPublishedDescription'),
      });
    } catch (publishError) {
      setError(getUserFacingError(publishError, t('jobPublishError')));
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
      toast.add({
        type: 'success',
        title: t(lifecycleActionSuccessTitles[action]),
        description: t(lifecycleActionSuccessDescriptions[action]),
      });
      setConfirmAction(null);
      if (action === 'delete') {
        router.replace(`/recruiter/companies/${companyId}/jobs`);
        return;
      }
      await reload();
    } catch (actionError) {
      setError(getUserFacingError(actionError, t('lifecycleError', { action })));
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
      if (result.status === 'PENDING' || result.status === 'PROCESSING') {
        toast.add({
          title: result.status === 'PENDING' ? t('analysisQueued') : t('processing'),
          description: t('analysisRunning'),
        });
      } else if (result.status === 'SUCCEEDED') {
        toast.add({
          type: 'success',
          title: t('ready'),
          description: t('analysisSucceeded'),
        });
      } else if (result.status === 'FAILED') {
        toast.add({
          type: 'error',
          title: t('analysisFailed'),
          description: translateProcessingError(
            'job-intelligence',
            result.errorCode,
            t('analysisFailedDescription'),
          ),
        });
      } else {
        toast.add({
          title: t('jobIntelligence'),
          description: t('analysisIsStatus', { status: labels.processingStatus(result.status) }),
        });
      }
    } catch (analysisError) {
      setError(getUserFacingError(analysisError, t('analysisError')));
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
    const skillNameById = new Map(skills.map((skill) => [skill.id, skill.name] as const));
    const softSkills = form.softSkills
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const knownSoft = new Set(softSkills.map((name) => name.toLocaleLowerCase()));
    for (const suggestion of output.softSkills ?? []) {
      const name = skillNameById.get(suggestion.skillId) ?? suggestion.matchedText;
      if (knownSoft.has(name.toLocaleLowerCase())) continue;
      knownSoft.add(name.toLocaleLowerCase());
      softSkills.push(name);
    }
    setForm({
      ...form,
      softSkills: softSkills.join('\n'),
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
      title: t('suggestionsStagedTitle'),
      description: t('suggestionsStagedDescription'),
    });
  }

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96" />
      </div>
    );
  if (error && !job)
    return (
      <PageEmptyState title={t('jobLoadErrorTitle')} description={error}>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError(null);
            setLoading(true);
            setAttempt((current) => current + 1);
          }}
        >
          {t('retry')}
        </Button>
      </PageEmptyState>
    );
  if (!job) return <PageEmptyState title={t('jobNotFound')} description={t('jobUnavailable')} />;

  const version = editableVersion(job);
  const lifecycleActions = canManage ? lifecycleActionsFor(job.status) : [];
  const canPublish =
    canManage &&
    Boolean(job.currentDraftVersion) &&
    ['DRAFT', 'PUBLISHED', 'PAUSED'].includes(job.status);
  const archived = job.status === 'ARCHIVED';
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Button
        nativeButton={false}
        variant="ghost"
        render={<Link href={`/recruiter/companies/${companyId}/jobs`} />}
      >
        <ArrowLeft />
        {t('backToJobs')}
      </Button>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {form?.title || version?.title || job.slug}
            </h1>
            <Badge variant="outline">{labels.jobStatus(job.status)}</Badge>
            {version ? (
              <Badge variant="primary-light">
                {t('versionStatusAndNo', {
                  status: labels.jobVersionStatus(version.versionStatus),
                  version: format.number(version.versionNo),
                })}
              </Badge>
            ) : null}
            {dirty ? <Badge variant="outline">{t('unsavedChanges')}</Badge> : null}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {jobStatusDescription(t, job.status)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          {canPublish ? (
            <Button disabled={publishing || saving || dirty} onClick={() => void publish()}>
              {publishing ? (
                <>
                  <Spinner />
                  {t('publishing')}
                </>
              ) : (
                <>
                  <Send />
                  {t('publishDraft')}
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
              {t('viewApplicants')}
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
          <AlertTitle>{t('jobActionFailed')}</AlertTitle>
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
            submitLabel={job.currentDraftVersion ? t('saveDraft') : t('createDraftFromPublished')}
            onSubmit={() => void save()}
          />
          {job.currentDraftVersion && job.currentPublishedVersion ? (
            <Card>
              <CardHeader>
                <CardTitle>{t('publishedSnapshot')}</CardTitle>
                <CardDescription>
                  {t('publishedSnapshotDescription', {
                    version: format.number(job.currentPublishedVersion.versionNo),
                  })}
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
            <CardTitle>{archived ? t('archivedSnapshot') : t('readonlySnapshot')}</CardTitle>
            <CardDescription>
              {archived ? t('archivedSnapshotDescription') : t('readonlySnapshotDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div className="font-medium">{version.title}</div>
            <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
              {version.summary ?? version.description}
            </p>
          </CardContent>
        </Card>
      ) : (
        <PageEmptyState
          title={t('noJobVersion')}
          description={t('noJobVersionDescription')}
          className="min-h-56"
        />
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
  const t = useTranslations('recruiter');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={t('jobActions')}
            disabled={pending != null}
          />
        }
      >
        {pending ? <Spinner /> : <Ellipsis />}
        {t('actions')}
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
                {t(lifecycleActionLabels[action])}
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
  const t = useTranslations('recruiter');
  if (!action) return null;
  const label = t(lifecycleActionLabels[action]);
  return (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('confirmJobAction', { action: label })}</AlertDialogTitle>
          <AlertDialogDescription>
            {lifecycleConfirmationDescription(t, action)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() => onConfirm(action)}
          >
            {pending ? <Spinner /> : null}
            {t('confirmAction', { action: label.toLowerCase() })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function JobVersionHistory({ versions }: { versions: ManagedJobDetail['versions'] }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const columns: AppDataGridColumn<ManagedJobDetail['versions'][number]>[] = [
    {
      accessorKey: 'title',
      header: t('title'),
      size: 360,
      cell: ({ row }) => <span className="block truncate font-medium">{row.original.title}</span>,
    },
    {
      id: 'version',
      header: t('versionColumn'),
      size: 120,
      cell: ({ row }) => (
        <Badge variant="outline" className="tabular-nums">
          {t('versionPrefix', { version: format.number(row.original.versionNo) })}
        </Badge>
      ),
    },
    {
      id: 'status',
      header: t('statusColumn'),
      size: 160,
      cell: ({ row }) => (
        <Badge variant={row.original.versionStatus === 'PUBLISHED' ? 'primary-light' : 'outline'}>
          {labels.jobVersionStatus(row.original.versionStatus)}
        </Badge>
      ),
    },
    {
      id: 'createdAt',
      header: t('createdColumn'),
      size: 160,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {format.date(row.original.createdAt)}
        </span>
      ),
    },
  ];
  return (
    <Frame>
      <FrameHeader>
        <FrameTitle>{t('versionHistory')}</FrameTitle>
        <FrameDescription>{t('versionHistoryDescription')}</FrameDescription>
      </FrameHeader>
      <FramePanel className="p-0">
        <AppDataGrid
          columns={columns}
          data={versions}
          getRowId={(row) => row.id}
          loading={false}
          minWidth={640}
          empty={<PageEmptyState title={t('versionHistory')} />}
        />
      </FramePanel>
    </Frame>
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

function lifecycleConfirmationDescription(
  t: ReturnType<typeof useTranslations>,
  action: ConfirmedJobLifecycleAction,
) {
  if (action === 'close') return t('confirmCloseDescription');
  if (action === 'archive') return t('confirmArchiveDescription');
  return t('confirmDeleteDescription');
}

function jobStatusDescription(t: ReturnType<typeof useTranslations>, status: string) {
  if (status === 'DRAFT') return t('statusDraftDescription');
  if (status === 'PUBLISHED') return t('statusPublishedDescription');
  if (status === 'PAUSED') return t('statusPausedDescription');
  if (status === 'CLOSED') return t('statusClosedDescription');
  if (status === 'ARCHIVED') return t('statusArchivedDescription');
  return t('statusDefaultDescription');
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

async function loadLatestIntelligence(
  companyId: string,
  jobId: string,
  versionId: string,
  signal?: AbortSignal,
) {
  const response = await apiRequest<{ run: JobIntelligenceRun | null }>(
    intelligenceUrl(companyId, jobId, versionId, 'latest'),
    { signal },
  );
  return response.run;
}
