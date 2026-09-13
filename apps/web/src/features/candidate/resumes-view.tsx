'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FileText, RefreshCw, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from '@hiresense/ui/components/attachment';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import type { ResumeListItem, ResumeParseRunItem } from '@/features/candidate/types';
import { apiRequest, apiUpload, getAuthSession, hasRole } from '@/lib/api-client';
import { ResumeManagerDialog } from './resume-manager-dialog';

export function ResumesView() {
  const router = useRouter();
  const [items, setItems] = useState<ResumeListItem[]>([]);
  const [parseRuns, setParseRuns] = useState<Record<string, ResumeParseRunItem | null>>({});
  const [name, setName] = useState('Primary CV');
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [reparsingResumeId, setReparsingResumeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    const nextItems = await apiRequest<ResumeListItem[]>('/api/resumes');
    setItems(nextItems);
    const nextParseRuns = await Promise.all(
      nextItems.map(async (resume) => {
        if (!resume.currentVersionId) return [resume.id, null] as const;
        const parseRun = await apiRequest<ResumeParseRunItem | null>(
          `/api/resumes/${resume.id}/versions/${resume.currentVersionId}/parse-runs/latest`,
        ).catch(() => null);
        return [resume.id, parseRun] as const;
      }),
    );
    setParseRuns(Object.fromEntries(nextParseRuns));
  }

  useEffect(() => {
    const active = Object.values(parseRuns).some(
      (run) => run && ['PENDING', 'PROCESSING'].includes(run.status),
    );
    if (!active) return;
    const timer = setInterval(() => void reload().catch(() => undefined), 2000);
    return () => clearInterval(timer);
  }, [parseRuns]);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'CANDIDATE')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        await reload();
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load resumes.');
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
      setError('Choose a PDF file to upload.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.set('name', name.trim() || 'Resume');
      formData.set('file', file);
      const created = await apiUpload<{
        id: string;
        currentVersionId: string | null;
        version: { id: string };
      }>('/api/resumes', formData);
      if (created.version?.id) {
        setParsing(true);
        await apiRequest(`/api/resumes/${created.id}/versions/${created.version.id}/parse-runs`, {
          method: 'POST',
        });
      }
      setFile(null);
      setFileInputKey((value) => value + 1);
      await reload();
      toast.add({
        type: 'success',
        title: 'Resume uploaded',
        description: created.version?.id
          ? 'Structured parsing has been queued and will update here automatically.'
          : 'The resume was uploaded successfully.',
      });
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Unable to upload resume.');
    } finally {
      setUploading(false);
      setParsing(false);
    }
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
      setParseRuns((current) => ({ ...current, [resume.id]: parseRun }));
      toast.add({
        type: 'success',
        title: 'Resume parsing queued',
        description: `Parser ${parseRun.pipeline.semanticVersion} is processing in the background.`,
      });
    } catch (reparseError) {
      setError(reparseError instanceof Error ? reparseError.message : 'Unable to reparse resume.');
    } finally {
      setReparsingResumeId(null);
    }
  }

  if (loading)
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <div className="grid gap-6 xl:grid-cols-[360px_1fr]">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resumes"
        description="Manage independent resumes and the current PDF version used for applications and baseline matching."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Resume action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid items-start gap-6 xl:grid-cols-[360px_1fr]">
        <form onSubmit={(event) => void upload(event)}>
          <Card>
            <CardHeader>
              <CardTitle>Upload resume</CardTitle>
              <CardDescription>
                Add a PDF and run structured parsing for skills, experience, and education.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="resumeName">Resume name</FieldLabel>
                  <Input
                    id="resumeName"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="resumeFile">PDF file</FieldLabel>
                  <Input
                    key={fileInputKey}
                    id="resumeFile"
                    type="file"
                    accept="application/pdf"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                  <FieldDescription>
                    {file ? file.name : 'Select a text-based PDF accepted by the HireSense parser.'}
                  </FieldDescription>
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter className="justify-end border-t">
              <Button type="submit" disabled={uploading}>
                {uploading ? (
                  <>
                    <Spinner />
                    {parsing ? 'Parsing' : 'Uploading'}
                  </>
                ) : (
                  <>
                    <Upload />
                    Upload resume
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        </form>
        <div className="space-y-3">
          {items.length === 0 ? (
            <Empty className="min-h-64 border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileText />
                </EmptyMedia>
                <EmptyTitle>No resumes yet</EmptyTitle>
                <EmptyDescription>
                  Upload your first PDF to make it available for job applications.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent />
            </Empty>
          ) : (
            items.map((resume) => {
              const parseRun = parseRuns[resume.id];
              const intelligence = parseRun?.result?.intelligence;
              const parseInFlight = parseRun && ['PENDING', 'PROCESSING'].includes(parseRun.status);
              return (
                <Card key={resume.id}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <FileText className="size-4 text-muted-foreground" />
                      {resume.name}
                    </CardTitle>
                    <CardDescription>
                      {resume.currentVersion
                        ? `Current v${resume.currentVersion.versionNo} · ${resume.currentVersion.file.originalFilename}`
                        : 'No current version'}
                    </CardDescription>
                    <CardAction className="flex items-center gap-2">
                      {resume.isDefault ? (
                        <Badge variant="secondary">Default</Badge>
                      ) : (
                        <Badge variant="outline">Resume</Badge>
                      )}
                      {resume.currentVersionId ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={reparsingResumeId === resume.id || !!parseInFlight}
                          onClick={() => void reparse(resume)}
                        >
                          {reparsingResumeId === resume.id ? <Spinner /> : <RefreshCw />}
                          {parseRun ? 'Reparse' : 'Parse'}
                        </Button>
                      ) : null}
                      <ResumeManagerDialog resume={resume} onChanged={reload} />
                    </CardAction>
                  </CardHeader>
                  {resume.currentVersion ? (
                    <CardContent>
                      <Attachment className="w-full">
                        <AttachmentMedia>
                          <FileText />
                        </AttachmentMedia>
                        <AttachmentContent>
                          <AttachmentTitle>
                            {resume.currentVersion.file.originalFilename}
                          </AttachmentTitle>
                          <AttachmentDescription>
                            v{resume.currentVersion.versionNo} ·{' '}
                            {Number(resume.currentVersion.file.sizeBytes).toLocaleString()} bytes ·
                            uploaded{' '}
                            {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                              new Date(resume.currentVersion.createdAt),
                            )}
                          </AttachmentDescription>
                        </AttachmentContent>
                      </Attachment>
                      {parseRun ? (
                        <div className="mt-4 rounded-lg border p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-medium">Resume intelligence</p>
                              <p className="text-xs text-muted-foreground">
                                {parseRun.pipeline.code} · v{parseRun.pipeline.semanticVersion}
                              </p>
                            </div>
                            <StatusBadge status={parseRun.status} />
                          </div>
                          {intelligence ? (
                            <div className="mt-4 grid gap-3 sm:grid-cols-3">
                              <div>
                                <p className="text-xs text-muted-foreground">Language</p>
                                <p className="mt-1 text-sm font-medium">
                                  {parseRun.detectedLanguage ?? 'Not detected'}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs text-muted-foreground">Unique experience</p>
                                <p className="mt-1 text-sm font-medium tabular-nums">
                                  {intelligence.experienceSummary.uniqueMonths} months
                                </p>
                              </div>
                              <div>
                                <p className="text-xs text-muted-foreground">Parsed sections</p>
                                <p className="mt-1 text-sm font-medium tabular-nums">
                                  {intelligence.sections.length}
                                </p>
                              </div>
                            </div>
                          ) : parseRun.status === 'FAILED' ? (
                            <p className="mt-3 text-sm text-muted-foreground">
                              {parseRun.errorMessage ??
                                'Structured parsing failed for this version.'}
                            </p>
                          ) : parseInFlight ? (
                            <p className="mt-3 text-sm text-muted-foreground">
                              Structured parsing is {parseRun.status.toLowerCase()}. This view
                              updates automatically.
                            </p>
                          ) : (
                            <p className="mt-3 text-sm text-muted-foreground">
                              This version uses the legacy parser output. Reparse with Parser V2 to
                              generate structured intelligence.
                            </p>
                          )}
                        </div>
                      ) : null}
                    </CardContent>
                  ) : null}
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
