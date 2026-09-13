'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { Download, Eye, FileText, Settings2, Star, Trash2, Upload, X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@hiresense/ui/components/alert-dialog';
import {
  Attachment,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from '@hiresense/ui/components/attachment';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@hiresense/ui/components/dialog';
import { Field, FieldDescription, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { ScrollArea } from '@hiresense/ui/components/scroll-area';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import type { ResumeDetail, ResumeListItem, ResumeVersionItem } from './types';
import { apiBlob, apiRequest, apiUpload } from '@/lib/api-client';

const PDFViewer = dynamic(
  () => import('@/components/extend/pdf-viewer').then((module) => module.PDFViewer),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

function formatBytes(value: string) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes)) return `${value} bytes`;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function ResumeManagerDialog({
  resume,
  onChanged,
}: {
  resume: ResumeListItem;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<ResumeDetail | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    url: string;
    fileName: string;
    versionNo: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const next = await apiRequest<ResumeDetail>(`/api/resumes/${resume.id}`);
        if (!cancelled) setDetail(next);
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load resume details.',
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, resume.id]);

  async function refresh() {
    const next = await apiRequest<ResumeDetail>(`/api/resumes/${resume.id}`);
    setDetail(next);
    await onChanged();
  }

  async function setDefault() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/resumes/${resume.id}/default`, { method: 'PATCH' });
      await refresh();
      toast.add({ type: 'success', title: 'Default resume updated' });
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : 'Unable to set default resume.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function addVersion() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.set('file', file);
      const created = await apiUpload<{ version: { id: string } }>(
        `/api/resumes/${resume.id}/versions`,
        formData,
      );
      await apiRequest(`/api/resumes/${resume.id}/versions/${created.version.id}/parse-runs`, {
        method: 'POST',
      });
      setFile(null);
      setFileKey((value) => value + 1);
      await refresh();
      toast.add({
        type: 'success',
        title: 'Resume version uploaded',
        description: 'Structured parsing has been queued.',
      });
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : 'Unable to upload resume version.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function download(version?: ResumeVersionItem) {
    setBusy(true);
    setError(null);
    try {
      const path = version
        ? `/api/resumes/${resume.id}/versions/${version.id}/download`
        : `/api/resumes/${resume.id}/download`;
      const blob = await apiBlob(path);
      saveBlob(
        blob,
        version?.file.originalFilename ??
          resume.currentVersion?.file.originalFilename ??
          `${resume.name}.pdf`,
      );
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Unable to download resume.');
    } finally {
      setBusy(false);
    }
  }

  async function openPreview(version: ResumeVersionItem) {
    setPreviewLoadingId(version.id);
    setError(null);
    try {
      const blob = await apiBlob(`/api/resumes/${resume.id}/versions/${version.id}/download`);
      setPreview({
        url: URL.createObjectURL(blob),
        fileName: version.file.originalFilename,
        versionNo: version.versionNo,
      });
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Unable to preview resume.');
    } finally {
      setPreviewLoadingId(null);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/resumes/${resume.id}`, { method: 'DELETE' });
      setOpen(false);
      await onChanged();
      toast.add({ type: 'success', title: 'Resume deleted' });
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Unable to delete resume.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setPreview(null);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Settings2 />
        Manage
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{resume.name}</DialogTitle>
          <DialogDescription>
            Manage the current PDF and immutable resume version history.
          </DialogDescription>
        </DialogHeader>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-48" />
          </div>
        ) : detail ? (
          <ScrollArea className={preview ? 'max-h-[32vh] pr-3' : 'max-h-[62vh] pr-3'}>
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                {detail.isDefault ? <Badge variant="secondary">Default resume</Badge> : null}
                {!detail.isDefault ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void setDefault()}
                  >
                    <Star /> Set default
                  </Button>
                ) : null}
                {detail.currentVersionId ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void download()}
                  >
                    <Download /> Download current
                  </Button>
                ) : null}
              </div>
              <div className="rounded-lg border p-4">
                <p className="mb-3 text-sm font-medium">Upload new version</p>
                <Field>
                  <FieldLabel htmlFor={`resume-version-${resume.id}`}>PDF file</FieldLabel>
                  <Input
                    key={fileKey}
                    id={`resume-version-${resume.id}`}
                    type="file"
                    accept="application/pdf"
                    disabled={busy}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                  <FieldDescription>
                    Existing application snapshots keep their original submitted version.
                  </FieldDescription>
                </Field>
                <Button
                  className="mt-3"
                  size="sm"
                  disabled={busy || !file}
                  onClick={() => void addVersion()}
                >
                  {busy ? <Spinner /> : <Upload />}
                  Upload version
                </Button>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">Version history</p>
                <div className="space-y-2">
                  {detail.versions.map((version) => (
                    <Attachment key={version.id} className="w-full">
                      <AttachmentMedia>
                        <FileText />
                      </AttachmentMedia>
                      <AttachmentContent>
                        <AttachmentTitle>
                          v{version.versionNo} · {version.file.originalFilename}
                        </AttachmentTitle>
                        <AttachmentDescription>
                          {formatBytes(version.file.sizeBytes)} ·{' '}
                          {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                            new Date(version.createdAt),
                          )}
                        </AttachmentDescription>
                      </AttachmentContent>
                      <AttachmentActions>
                        {version.id === detail.currentVersionId ? (
                          <Badge variant="outline">Current</Badge>
                        ) : null}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Preview version ${version.versionNo}`}
                          disabled={previewLoadingId !== null}
                          onClick={() => void openPreview(version)}
                        >
                          {previewLoadingId === version.id ? <Spinner /> : <Eye />}
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Download version ${version.versionNo}`}
                          disabled={busy}
                          onClick={() => void download(version)}
                        >
                          <Download />
                        </Button>
                      </AttachmentActions>
                    </Attachment>
                  ))}
                </div>
              </div>
            </div>
          </ScrollArea>
        ) : null}
        {preview ? (
          <div className="overflow-hidden rounded-lg border">
            <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">Preview v{preview.versionNo}</p>
                <p className="truncate text-xs text-muted-foreground">{preview.fileName}</p>
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close PDF preview"
                onClick={() => setPreview(null)}
              >
                <X />
              </Button>
            </div>
            <div className="h-[52vh] min-h-96">
              <PDFViewer
                src={preview.url}
                fileName={preview.fileName}
                showDownload={false}
                showUpload={false}
              />
            </div>
          </div>
        ) : null}
        <DialogFooter className="justify-between sm:justify-between">
          <AlertDialog>
            <AlertDialogTrigger render={<Button variant="destructive" disabled={busy} />}>
              <Trash2 /> Delete resume
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {resume.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes the resume from your workspace. Applications already submitted keep
                  their snapshotted resume version.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {busy ? <Spinner /> : <Trash2 />} Delete resume
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
