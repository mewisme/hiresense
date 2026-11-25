'use client';

import { useTranslations } from 'next-intl';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Card, CardContent } from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { ResumeProfileView } from '@/features/resume-profile/resume-profile-view';
import type { CandidateResumeProfileView } from '@/features/resume-profile/types';
import { useResumeProfileResource } from '@/features/resume-profile/use-resume-profile-resource';
import type { ResumeParseRunItem } from './types';
import { resumeWarningNoticeKeys } from './resume-warning-notices';

/** Analysis beside the PDF: the extracted profile and the candidate-visible warnings. */
export function ResumePreviewAnalysis({
  resumeId,
  versionId,
}: {
  resumeId: string;
  versionId: string;
}) {
  const t = useTranslations('candidate');
  const tr = useTranslations('resumeProfile');
  const base = `/api/resumes/${resumeId}/versions/${versionId}`;
  const profile = useResumeProfileResource<CandidateResumeProfileView>(
    `${base}/profile`,
    'preview',
    tr('loadError'),
  );
  const parseRun = useResumeProfileResource<ResumeParseRunItem | null>(
    `${base}/parse-runs/latest`,
    'preview',
    tr('loadError'),
  );
  const warningKeys = resumeWarningNoticeKeys(parseRun.data?.result?.intelligence?.warnings);

  return (
    <Card className="min-w-0">
      <CardContent>
        <Tabs defaultValue="profile" className="gap-4">
          <TabsList>
            <TabsTrigger value="profile">{t('previewTabProfile')}</TabsTrigger>
            <TabsTrigger value="warnings">
              {t('previewTabWarnings')}
              {warningKeys.length ? ` (${warningKeys.length})` : ''}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="profile">
            {profile.loading ? <Skeleton className="h-64 w-full" aria-busy="true" /> : null}
            {profile.error ? (
              <Alert variant="destructive">
                <AlertDescription>{profile.error}</AlertDescription>
              </Alert>
            ) : null}
            {!profile.loading && !profile.error && profile.data?.status !== 'READY' ? (
              <p className="text-sm text-muted-foreground">{tr('candidateUnavailable')}</p>
            ) : null}
            {profile.data?.status === 'READY' ? (
              <ResumeProfileView profile={profile.data.profile} />
            ) : null}
          </TabsContent>
          <TabsContent value="warnings">
            {parseRun.loading ? <Skeleton className="h-24 w-full" aria-busy="true" /> : null}
            {parseRun.error ? (
              <Alert variant="destructive">
                <AlertDescription>{parseRun.error}</AlertDescription>
              </Alert>
            ) : null}
            {!parseRun.loading && !parseRun.error && warningKeys.length === 0 ? (
              <PageEmptyState title={t('previewNoWarnings')} />
            ) : null}
            {warningKeys.length ? (
              <div className="flex flex-col gap-2">
                {warningKeys.map((key) => (
                  <Alert key={key} role="note">
                    <AlertDescription>{t(key)}</AlertDescription>
                  </Alert>
                ))}
              </div>
            ) : null}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
