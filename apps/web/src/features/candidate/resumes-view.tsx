'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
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
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import type { ResumeListItem, ResumeParseRunItem } from '@/features/candidate/types';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import {
  apiRequest,
  apiUpload,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';
import { CategoryFilter } from '@/components/reui/category-filter';
import { ResumeCard, isParseActive } from './resume-card';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import {
  subscribeInvalidation,
  type RealtimeSubscription,
} from '@/lib/realtime/invalidation-store';

interface ResumeSnapshot {
  items: ResumeListItem[];
  parseRuns: Record<string, ResumeParseRunItem | null>;
}

const EMPTY_SNAPSHOT: ResumeSnapshot = { items: [], parseRuns: {} };

export function ResumesView() {
  const t = useTranslations('candidate');
  const tCommon = useTranslations('common');
  const labels = useDomainLabels();
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<ResumeSnapshot>(EMPTY_SNAPSHOT);
  const { items, parseRuns } = snapshot;
  const [pollError, setPollError] = useState<string | null>(null);
  const generationRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [reparsingResumeId, setReparsingResumeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parseFilter, setParseFilter] = useState('ALL');
  const [notice, setNotice] = useState<{ title: string; description: string } | null>(null);

  const supersedeReloads = useCallback(() => {
    generationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  // Fetch list + latest parse runs as one snapshot. A newer reload (upload, reparse, manual
  // refresh, unmount) supersedes an older one, whose result is dropped.
  const reload = useCallback(async (): Promise<void> => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    generationRef.current += 1;
    const generation = generationRef.current;
    try {
      const nextItems = await apiRequest<ResumeListItem[]>('/api/resumes', {
        signal: controller.signal,
      });
      const nextParseRuns = await Promise.all(
        nextItems.map(async (resume) => {
          if (!resume.currentVersionId) return [resume.id, null] as const;
          const parseRun = await apiRequest<ResumeParseRunItem | null>(
            `/api/resumes/${resume.id}/versions/${resume.currentVersionId}/parse-runs/latest`,
            { signal: controller.signal },
          );
          return [resume.id, parseRun] as const;
        }),
      );
      if (generationRef.current !== generation) return;
      setSnapshot({ items: nextItems, parseRuns: Object.fromEntries(nextParseRuns) });
      setPollError(null);
    } catch (reloadError) {
      if (generationRef.current !== generation) return;
      throw reloadError;
    }
  }, []);

  const pollOnce = useCallback(async () => {
    try {
      await reload();
    } catch (pollFailure) {
      setPollError(getUserFacingError(pollFailure, t('resumesPollError')));
    }
  }, [reload, t]);

  const snapshotRef = useRef(snapshot);
  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  // Realtime refreshes reload REST snapshots without touching loading state, filters or other UI
  // state. A newer reload (upload, reparse, manual retry) drops an older refresh's result.
  const refreshLatest = useCallback(
    async (resumeId: string, versionId: string, signal: AbortSignal) => {
      const generation = generationRef.current;
      try {
        const parseRun = await apiRequest<ResumeParseRunItem | null>(
          `/api/resumes/${resumeId}/versions/${versionId}/parse-runs/latest`,
          { signal },
        );
        // A parse that just succeeded may have suggested a CV name: reload the list so the
        // heading and selectors follow the status change.
        const previous = snapshotRef.current.parseRuns[resumeId];
        const justSucceeded =
          parseRun?.status === 'SUCCEEDED' &&
          (previous?.id !== parseRun.id || previous.status !== 'SUCCEEDED');
        const renamed = justSucceeded
          ? (await apiRequest<ResumeListItem[]>('/api/resumes', { signal })).find(
              (item) => item.id === resumeId,
            )
          : undefined;
        if (signal.aborted || generationRef.current !== generation) return;
        setSnapshot((current) => {
          const resume = current.items.find((item) => item.id === resumeId);
          if (!resume || resume.currentVersionId !== versionId) return current;
          const items = renamed
            ? current.items.map((item) =>
                item.id === resumeId
                  ? {
                      ...item,
                      name: renamed.name,
                      suggestedName: renamed.suggestedName,
                      nameIsCustom: renamed.nameIsCustom,
                    }
                  : item,
              )
            : current.items;
          if (
            items === current.items &&
            JSON.stringify(current.parseRuns[resumeId]) === JSON.stringify(parseRun)
          )
            return current;
          return { items, parseRuns: { ...current.parseRuns, [resumeId]: parseRun } };
        });
        setPollError(null);
      } catch (refreshError) {
        if (signal.aborted || generationRef.current !== generation) return;
        setPollError(getUserFacingError(refreshError, t('resumesPollError')));
        throw refreshError;
      }
    },
    [t],
  );

  // List reconcile: a CV added, removed or re-versioned elsewhere. Only resumes whose current
  // version is new are fetched for their latest parse; known ones keep their last snapshot.
  const refreshList = useCallback(
    async (signal: AbortSignal) => {
      const generation = generationRef.current;
      try {
        const nextItems = await apiRequest<ResumeListItem[]>('/api/resumes', { signal });
        const known = snapshotRef.current.items;
        const fetched = await Promise.all(
          nextItems
            .filter(
              (resume) =>
                resume.currentVersionId &&
                known.find((item) => item.id === resume.id)?.currentVersionId !==
                  resume.currentVersionId,
            )
            .map(async (resume) => {
              const parseRun = await apiRequest<ResumeParseRunItem | null>(
                `/api/resumes/${resume.id}/versions/${resume.currentVersionId}/parse-runs/latest`,
                { signal },
              );
              return [resume.id, parseRun] as const;
            }),
        );
        if (signal.aborted || generationRef.current !== generation) return;
        const fresh = new Map(fetched);
        setSnapshot((current) => {
          const parseRuns = Object.fromEntries(
            nextItems.map((resume) => [
              resume.id,
              fresh.has(resume.id)
                ? (fresh.get(resume.id) ?? null)
                : resume.currentVersionId
                  ? (current.parseRuns[resume.id] ?? null)
                  : null,
            ]),
          );
          if (
            JSON.stringify(current.items) === JSON.stringify(nextItems) &&
            JSON.stringify(current.parseRuns) === JSON.stringify(parseRuns)
          )
            return current;
          return { items: nextItems, parseRuns };
        });
        setPollError(null);
      } catch (refreshError) {
        if (signal.aborted || generationRef.current !== generation) return;
        setPollError(getUserFacingError(refreshError, t('resumesPollError')));
        throw refreshError;
      }
    },
    [t],
  );

  useRealtimeInvalidation({
    key: 'candidate-resumes:list',
    topics: ['me'],
    // Per-CV subscriptions below handle parse events; the list only reconciles on
    // reconnect, focus and the safety sweep (new/removed CVs), never per event.
    resources: [],
    mode: 'collection',
    enabled: !loading,
    refresh: refreshList,
  });

  // One subscription per CV (current version): an event carries the resume id, so only that
  // CV's latest parse run is refetched. Pending/processing CVs get the active safety sweep.
  const resumeKeys = items
    .filter((resume) => resume.currentVersionId)
    .map((resume) => `${resume.id}:${resume.currentVersionId}`)
    .join('|');
  const resumeSubscriptions = useRef<
    Map<string, { resumeId: string; subscription: RealtimeSubscription }>
  >(new Map());
  useEffect(() => {
    if (loading) return;
    const created = new Map<string, { resumeId: string; subscription: RealtimeSubscription }>();
    for (const resume of snapshotRef.current.items) {
      const versionId = resume.currentVersionId;
      if (!versionId) continue;
      created.set(`${resume.id}:${versionId}`, {
        resumeId: resume.id,
        subscription: subscribeInvalidation({
          key: `candidate-resume-latest:${resume.id}:${versionId}`,
          topics: ['me'],
          resources: ['resume-analysis'],
          entityId: resume.id,
          mode: 'active-run',
          active: isParseActive(snapshotRef.current.parseRuns[resume.id]),
          refresh: (signal) => refreshLatest(resume.id, versionId, signal),
        }),
      });
    }
    resumeSubscriptions.current = created;
    return () => {
      resumeSubscriptions.current = new Map();
      for (const { subscription } of created.values()) subscription();
    };
  }, [loading, resumeKeys, refreshLatest]);
  useEffect(() => {
    for (const { resumeId, subscription } of resumeSubscriptions.current.values())
      subscription.setActive(isParseActive(parseRuns[resumeId]));
  }, [parseRuns]);

  useEffect(() => supersedeReloads, [supersedeReloads]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!session || !hasWorkspaceAccess(session, 'candidate')) {
          router.replace('/login');
          return;
        }
        await reload();
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('resumesLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) {
      setError(t('resumesChooseFileError'));
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    let created: {
      id: string;
      currentVersionId: string | null;
      version: { id: string };
    };
    try {
      const formData = new FormData();
      formData.set('file', file);
      created = await apiUpload<typeof created>('/api/resumes', formData);
    } catch (uploadError) {
      setError(getUserFacingError(uploadError, t('resumesUploadError')));
      setUploading(false);
      return;
    }

    // The CV now exists: from here on a failure is only a partial success.
    setFile(null);
    setFileInputKey((value) => value + 1);
    let parseRequestFailed = false;
    if (created.version?.id) {
      setParsing(true);
      try {
        await apiRequest(`/api/resumes/${created.id}/versions/${created.version.id}/parse-runs`, {
          method: 'POST',
        });
      } catch {
        parseRequestFailed = true;
      }
    }
    try {
      await reload();
    } catch (reloadError) {
      setPollError(getUserFacingError(reloadError, t('resumesPollError')));
    }
    if (parseRequestFailed) {
      const partial = {
        title: t('resumesUploadedParseFailedTitle'),
        description: t('resumesUploadedParseFailedDesc'),
      };
      setNotice(partial);
      toast.add({ type: 'warning', ...partial });
    } else {
      toast.add({
        type: 'success',
        title: t('resumesUploadedTitle'),
        description: created.version?.id ? t('resumesUploadedQueued') : t('resumesUploadedPlain'),
      });
    }
    setUploading(false);
    setParsing(false);
  }

  async function reparse(resume: ResumeListItem) {
    if (!resume.currentVersionId) return;
    setReparsingResumeId(resume.id);
    setError(null);
    try {
      const parseRun = await apiRequest<ResumeParseRunItem>(
        `/api/resumes/${resume.id}/versions/${resume.currentVersionId}/parse-runs/reparse`,
        { method: 'POST' },
      );
      supersedeReloads();
      setSnapshot((current) => ({
        ...current,
        parseRuns: { ...current.parseRuns, [resume.id]: parseRun },
      }));
      toast.add({
        type: 'success',
        title: t('resumesParsingQueuedTitle'),
        description: t('resumesParsingQueuedDesc'),
      });
    } catch (reparseError) {
      setError(getUserFacingError(reparseError, t('resumesReparseError')));
    } finally {
      setReparsingResumeId(null);
    }
  }

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );

  const visibleItems = items.filter((resume) => {
    if (parseFilter === 'ALL') return true;
    const run = parseRuns[resume.id];
    if (parseFilter === 'PARSED') return run?.status === 'SUCCEEDED';
    if (parseFilter === 'PENDING') return !!run && ['PENDING', 'PROCESSING'].includes(run.status);
    if (parseFilter === 'FAILED') return run?.status === 'FAILED';
    return true;
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader serif title={t('resumesTitle')} description={t('resumesDescription')} />
      {notice ? (
        <Alert role="status">
          <AlertTitle>{notice.title}</AlertTitle>
          <AlertDescription>{notice.description}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('resumesActionFailedTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {pollError ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{t('resumesActionFailedTitle')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{pollError}</span>
            <Button size="sm" variant="outline" onClick={() => void pollOnce()}>
              {tCommon('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid w-full min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <form onSubmit={(event) => void upload(event)} className="w-full min-w-0">
          <Card>
            <CardHeader>
              <CardTitle>{t('resumesUploadTitle')}</CardTitle>
              <CardDescription>{t('resumesUploadDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="resumeFile">{t('resumesFileLabel')}</FieldLabel>
                  <Input
                    key={fileInputKey}
                    id="resumeFile"
                    type="file"
                    accept="application/pdf"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                  <FieldDescription>{file ? file.name : t('resumesFileHint')}</FieldDescription>
                  <FieldDescription>{t('resumesNameAutoHint')}</FieldDescription>
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter className="justify-end border-t">
              <Button type="submit" disabled={uploading}>
                {uploading ? (
                  <>
                    <Spinner />
                    {parsing ? t('resumesParsing') : t('resumesUploading')}
                  </>
                ) : (
                  <>
                    <Upload />
                    {t('resumesUploadTitle')}
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        </form>
        <Frame className="min-w-0">
          {items.length > 0 ? (
            <FrameHeader>
              <CategoryFilter
                options={[
                  { value: 'ALL', label: t('savedFilterAll') },
                  { value: 'PARSED', label: labels.processingStatus('SUCCEEDED') },
                  { value: 'PENDING', label: labels.processingStatus('PROCESSING') },
                  { value: 'FAILED', label: labels.processingStatus('FAILED') },
                ]}
                value={parseFilter}
                onChange={setParseFilter}
                ariaLabel={t('resumesFilterLabel')}
                size="sm"
              />
            </FrameHeader>
          ) : null}
          {items.length === 0 ? (
            <FramePanel>
              <PageEmptyState
                title={t('resumesEmptyTitle')}
                description={t('resumesEmptyDescription')}
                icon={<FileText />}
              />
            </FramePanel>
          ) : visibleItems.length === 0 ? (
            <FramePanel>
              <PageEmptyState
                title={t('resumesFilteredEmptyTitle')}
                description={t('resumesFilteredEmptyDescription')}
                icon={<FileText />}
              />
            </FramePanel>
          ) : (
            visibleItems.map((resume) => (
              <ResumeCard
                key={resume.id}
                resume={resume}
                parseRun={parseRuns[resume.id]}
                reparsing={reparsingResumeId === resume.id}
                onReparse={() => void reparse(resume)}
                onChanged={reload}
              />
            ))
          )}
        </Frame>
      </div>
    </div>
  );
}
