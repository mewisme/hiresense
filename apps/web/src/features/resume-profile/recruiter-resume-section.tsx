'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@hiresense/ui/components/dialog';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import type { ResumeAnalysisState } from '@hiresense/types';
import { apiBlob, getUserFacingError } from '@/lib/api-client';
import { ResumeAnalysisControl } from './resume-analysis-control';
import { ResumeProfileView } from './resume-profile-view';
import type { RecruiterResumeProfileView } from './types';
import { useResumeProfileResource } from './use-resume-profile-resource';

const PDFViewer = dynamic(
  () => import('@/components/extend/pdf-viewer').then((module) => module.PDFViewer),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

export function RecruiterResumeSection({
  applicationPath,
  refreshToken,
  onAnalysisChanged,
}: {
  /** `/api/companies/:companyId/applications/:applicationId` */
  applicationPath: string;
  refreshToken: number;
  /** The CV analysis settled or changed; the page should reload dependent data. */
  onAnalysisChanged?: (state: ResumeAnalysisState) => void;
}) {
  const t = useTranslations('resumeProfile');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [profileReload, setProfileReload] = useState(0);
  const { loading, data, error } = useResumeProfileResource<RecruiterResumeProfileView>(
    `${applicationPath}/resume/profile`,
    `${refreshToken}:${profileReload}`,
    t('loadError'),
  );

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function openOriginal() {
    setPreviewError(null);
    setPreviewOpen(true);
    if (previewUrl) return;
    setPreviewLoading(true);
    try {
      const blob = await apiBlob(`${applicationPath}/resume/preview`, { method: 'POST' });
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (loadError) {
      setPreviewError(getUserFacingError(loadError, t('previewError')));
    } finally {
      setPreviewLoading(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('recruiterTitle')}</CardTitle>
        <CardDescription>{t('recruiterDescription')}</CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ResumeAnalysisControl
              analysisPath={`${applicationPath}/resume/analysis`}
              onChanged={(state) => {
                setProfileReload((count) => count + 1);
                onAnalysisChanged?.(state);
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={previewLoading}
              onClick={() => void openOriginal()}
            >
              {previewLoading ? <Spinner /> : <FileText />}
              {t('openOriginal')}
            </Button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : data?.status === 'READY' ? (
          <ResumeProfileView profile={data.profile} notices={data.notices} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('recruiterUnavailable')}</p>
        )}
      </CardContent>
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="flex h-[92vh] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{t('previewTitle')}</DialogTitle>
            <DialogDescription>{t('previewDescription')}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border">
            {previewUrl ? (
              <PDFViewer
                src={previewUrl}
                fileName={t('previewFileName')}
                showDownload={false}
                showUpload={false}
              />
            ) : previewError ? (
              <p role="alert" className="p-4 text-sm text-destructive">
                {previewError}
              </p>
            ) : (
              <Skeleton className="h-full w-full" />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
