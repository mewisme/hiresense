'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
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
import { Badge } from '@/components/reui/badge';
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
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiBlob, apiRequest, apiUpload, getUserFacingError } from '@/lib/api-client';

const PDFViewer = dynamic(
  () => import('@/components/extend/pdf-viewer').then((module) => module.PDFViewer),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

function formatBytes(value: string) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes)) return `${value} B`;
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
  const t = useTranslations('candidate');
  const format = useAppFormatters();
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
  const [notice, setNotice] = useState<string | null>(null);
  // null = not editing: the field follows the current name, so a parse hint that changes the
  // automatic name never overwrites what the user is typing.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameValue = nameDraft ?? resume.name;
  const trimmedName = nameValue.trim();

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
        if (!cancelled) setError(getUserFacingError(loadError, t('managerLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, resume.id, t]);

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
      toast.add({ type: 'success', title: t('managerDefaultUpdated') });
    } catch (actionError) {
      setError(getUserFacingError(actionError, t('managerSetDefaultError')));
    } finally {
      setBusy(false);
    }
  }

  async function saveName(next: string | null) {
    setRenaming(true);
    setNameError(null);
    try {
      await apiRequest(`/api/resumes/${resume.id}/name`, {
        method: 'PATCH',
        body: JSON.stringify({ name: next }),
      });
    } catch (actionError) {
      setNameError(getUserFacingError(actionError, t('managerNameSaveError')));
      setRenaming(false);
      return;
    }
    setNameDraft(null);
    toast.add({ type: 'success', title: t('managerNameSavedTitle') });
    try {
      await refresh();
    } catch (refreshError) {
      setError(getUserFacingError(refreshError, t('managerLoadError')));
    }
    setRenaming(false);
  }

  async function addVersion() {
    if (!file) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let created: { version: { id: string } };
    try {
      const formData = new FormData();
      formData.set('file', file);
      created = await apiUpload<typeof created>(`/api/resumes/${resume.id}/versions`, formData);
    } catch (actionError) {
      setError(getUserFacingError(actionError, t('managerUploadError')));
      setBusy(false);
      return;
    }

    // The version now exists: from here on a failure is only a partial success.
    setFile(null);
    setFileKey((value) => value + 1);
    let parseRequestFailed = false;
    try {
      await apiRequest(`/api/resumes/${resume.id}/versions/${created.version.id}/parse-runs`, {
        method: 'POST',
      });
    } catch {
      parseRequestFailed = true;
    }
    // refresh() reloads the version list and the parent snapshot, whose poll then follows the
    // queued parse status.
    try {
      await refresh();
    } catch (refreshError) {
      setError(getUserFacingError(refreshError, t('managerLoadError')));
    }
    if (parseRequestFailed) {
      const title = t('resumesUploadedParseFailedTitle');
      setNotice(`${title}. ${t('resumesUploadedParseFailedDesc')}`);
      toast.add({
        type: 'warning',
        title,
        description: t('resumesUploadedParseFailedDesc'),
      });
    } else {
      toast.add({
        type: 'success',
        title: t('managerVersionUploadedTitle'),
        description: t('managerVersionUploadedDescription'),
      });
    }
    setBusy(false);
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
      setError(getUserFacingError(actionError, t('managerDownloadError')));
    } finally {
      setBusy(false);
    }
  }

  async function openPreview(version: ResumeVersionItem) {
    setPreviewLoadingId(version.id);
    setError(null);
    try {
      const blob = await apiBlob(`/api/resumes/${resume.id}/versions/${version.id}/preview`);
      setPreview({
        url: URL.createObjectURL(blob),
        fileName: version.file.originalFilename,
        versionNo: version.versionNo,
      });
    } catch (actionError) {
      setError(getUserFacingError(actionError, t('managerPreviewError')));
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
      toast.add({ type: 'success', title: t('managerDeletedTitle') });
    } catch (actionError) {
      setError(getUserFacingError(actionError, t('managerDeleteError')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        setNameDraft(null);
        setNameError(null);
        if (!nextOpen) setPreview(null);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Settings2 />
        {t('managerManageButton')}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{resume.name}</DialogTitle>
          <DialogDescription>{t('managerDescription')}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        ) : null}
        {loading ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-48" />
          </div>
        ) : detail ? (
          <ScrollArea className={preview ? 'max-h-[32vh] pr-3' : 'max-h-[62vh] pr-3'}>
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-center gap-2">
                {detail.isDefault ? (
                  <Badge variant="primary-light">{t('managerDefaultResumeBadge')}</Badge>
                ) : null}
                {!detail.isDefault ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void setDefault()}
                  >
                    <Star /> {t('managerSetDefault')}
                  </Button>
                ) : null}
                {detail.currentVersionId ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void download()}
                  >
                    <Download /> {t('managerDownloadCurrent')}
                  </Button>
                ) : null}
              </div>
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (nameDraft !== null && trimmedName.length > 0) void saveName(trimmedName);
                }}
              >
                <Field>
                  <FieldLabel htmlFor={`resume-name-${resume.id}`}>
                    {t('resumesNameLabel')}
                  </FieldLabel>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id={`resume-name-${resume.id}`}
                      value={nameValue}
                      maxLength={120}
                      disabled={renaming}
                      onChange={(event) => setNameDraft(event.target.value)}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={renaming || nameDraft === null || trimmedName.length === 0}
                    >
                      {renaming ? <Spinner /> : null}
                      {t('managerNameSave')}
                    </Button>
                  </div>
                  <FieldDescription>
                    {resume.suggestedName
                      ? t('managerNameSuggestedHint', { name: resume.suggestedName })
                      : t('managerNameFromFileHint')}
                  </FieldDescription>
                </Field>
                {nameError ? (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {nameError}
                  </p>
                ) : null}
                {resume.nameIsCustom ? (
                  <Button
                    className="mt-3"
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={renaming}
                    onClick={() => void saveName(null)}
                  >
                    {resume.suggestedName ? t('managerNameUseSuggested') : t('managerNameUseFile')}
                  </Button>
                ) : null}
              </form>
              <div className="flex flex-col gap-3 border-t pt-5">
                <p className="text-sm font-medium">{t('managerUploadNewVersion')}</p>
                <Field>
                  <FieldLabel htmlFor={`resume-version-${resume.id}`}>
                    {t('managerPdfFileLabel')}
                  </FieldLabel>
                  <Input
                    key={fileKey}
                    id={`resume-version-${resume.id}`}
                    type="file"
                    accept="application/pdf"
                    disabled={busy}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                  <FieldDescription>{t('managerSnapshotHint')}</FieldDescription>
                </Field>
                <Button
                  className="mt-3"
                  size="sm"
                  disabled={busy || !file}
                  onClick={() => void addVersion()}
                >
                  {busy ? <Spinner /> : <Upload />}
                  {t('managerUploadVersion')}
                </Button>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">{t('managerVersionHistory')}</p>
                <div className="flex flex-col gap-2">
                  {detail.versions.map((version) => (
                    <Attachment key={version.id} className="w-full">
                      <AttachmentMedia>
                        <FileText />
                      </AttachmentMedia>
                      <AttachmentContent>
                        <AttachmentTitle>
                          {t('managerVersionTitle', {
                            version: version.versionNo,
                            filename: version.file.originalFilename,
                          })}
                        </AttachmentTitle>
                        <AttachmentDescription>
                          {t('managerVersionLine', {
                            size: formatBytes(version.file.sizeBytes),
                            date: format.date(version.createdAt),
                          })}
                        </AttachmentDescription>
                      </AttachmentContent>
                      <AttachmentActions>
                        {version.id === detail.currentVersionId ? (
                          <Badge variant="outline">{t('managerCurrentBadge')}</Badge>
                        ) : null}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t('managerPreviewAria', { version: version.versionNo })}
                          disabled={previewLoadingId !== null}
                          onClick={() => void openPreview(version)}
                        >
                          {previewLoadingId === version.id ? <Spinner /> : <Eye />}
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t('managerDownloadAria', { version: version.versionNo })}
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
                <p className="truncate text-sm font-medium">
                  {t('managerPreviewTitle', { version: preview.versionNo })}
                </p>
                <p className="truncate text-xs text-muted-foreground">{preview.fileName}</p>
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('managerClosePreview')}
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
              <Trash2 /> {t('managerDeleteResume')}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('managerDeleteConfirmTitle', { name: resume.name })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('managerDeleteConfirmDescription')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('managerCancel')}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {busy ? <Spinner /> : <Trash2 />} {t('managerDeleteResume')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t('managerDone')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
