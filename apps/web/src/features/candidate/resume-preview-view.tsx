'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Frame, FramePanel } from '@/components/reui/frame';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { ResumePreviewAnalysis } from './resume-preview-analysis';
import type { ResumeDetail } from './types';
import {
  apiBlob,
  apiRequest,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';

const PDFViewer = dynamic(
  () => import('@/components/extend/pdf-viewer').then((module) => module.PDFViewer),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

export function ResumePreviewView({
  resumeId,
  versionId,
}: {
  resumeId: string;
  versionId: string;
}) {
  const t = useTranslations('candidate');
  const router = useRouter();
  const [detail, setDetail] = useState<ResumeDetail | null>(null);
  const [preview, setPreview] = useState<{
    url: string;
    fileName: string;
    versionNo: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    return () => {
      if (preview?.url.startsWith('blob:')) {
        URL.revokeObjectURL(preview.url);
      }
    };
  }, [preview?.url]);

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
        const nextDetail = await apiRequest<ResumeDetail>(`/api/resumes/${resumeId}`);
        if (cancelled) return;
        setDetail(nextDetail);
        const version = nextDetail.versions.find((item) => item.id === versionId);
        if (!version) return;
        const blob = await apiBlob(`/api/resumes/${resumeId}/versions/${versionId}/preview`, {
          method: 'POST',
        });
        if (cancelled) return;
        const blobUrl = URL.createObjectURL(blob);
        setPreview({
          url: blobUrl,
          fileName: version.file.originalFilename,
          versionNo: version.versionNo,
        });
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('previewError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [resumeId, versionId, router]);

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-[calc(100dvh-9rem)] min-h-[520px] w-full" />
      </div>
    );

  if (error)
    return (
      <div className="flex flex-col gap-6">
        <PageEmptyState title={t('previewError')} description={error}>
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href="/candidate/resumes" />}
          >
            <ArrowLeft />
            {t('previewBack')}
          </Button>
        </PageEmptyState>
      </div>
    );

  const version = detail?.versions.find((item) => item.id === versionId) ?? null;
  if (detail && !version)
    return (
      <div className="flex flex-col gap-6">
        <PageEmptyState title={detail.name} description={t('previewVersionNotFound')}>
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href="/candidate/resumes" />}
          >
            <ArrowLeft />
            {t('previewBack')}
          </Button>
        </PageEmptyState>
      </div>
    );

  if (!detail || !version || !preview)
    return (
      <div className="flex flex-col gap-6">
        <PageEmptyState title={t('previewError')} description={t('previewError')} />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif
        title={t('previewTitle', { name: detail.name, version: preview.versionNo })}
        description={version.file.originalFilename}
        action={
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href="/candidate/resumes" />}
          >
            <ArrowLeft />
            {t('previewBack')}
          </Button>
        }
      />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Frame className="min-w-0">
          <FramePanel className="p-0">
            <div className="flex h-[calc(100dvh-9rem)] min-h-[520px] flex-col">
              <PDFViewer
                src={preview.url}
                fileName={version.file.originalFilename}
                showDownload={false}
                showUpload={false}
              />
            </div>
          </FramePanel>
        </Frame>
        <ResumePreviewAnalysis resumeId={resumeId} versionId={versionId} />
      </div>
    </div>
  );
}
