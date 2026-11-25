'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Files } from 'lucide-react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageEmptyState } from '@/components/page/page-empty-state';
import type { ResumeListItem } from '@/features/candidate/types';
import { ResumeProfileView, type ResumeProfileSection } from './resume-profile-view';
import type { CandidateResumeProfileView } from './types';
import { useResumeProfileResource } from './use-resume-profile-resource';

/** Candidate profile sections that come from the extracted résumé (read-only here). */
export type ProfileResumeSection = Extract<
  ResumeProfileSection,
  'experience' | 'education' | 'skills'
>;

function SectionFrame({
  title,
  resumeName,
  children,
}: {
  title: string;
  resumeName?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations('resumeProfile');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {resumeName ? (
          <CardDescription>{t('profileSource', { name: resumeName })}</CardDescription>
        ) : null}
        <CardAction>
          <Button
            nativeButton={false}
            size="sm"
            variant="outline"
            render={<Link href="/candidate/resumes" />}
          >
            {t('profileManageResumes')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function LoadedProfile({
  resume,
  versionId,
  section,
  title,
}: {
  resume: ResumeListItem;
  versionId: string;
  section: ProfileResumeSection;
  title: string;
}) {
  const t = useTranslations('resumeProfile');
  const { loading, data, error } = useResumeProfileResource<CandidateResumeProfileView>(
    `/api/resumes/${resume.id}/versions/${versionId}/profile`,
    versionId,
    t('loadError'),
  );

  return (
    <SectionFrame title={title} resumeName={resume.name}>
      {loading ? <Skeleton className="h-32 w-full" aria-busy="true" /> : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {!loading && !error && data?.status !== 'READY' ? (
        <p className="text-sm text-muted-foreground">{t('candidateUnavailable')}</p>
      ) : null}
      {data?.status === 'READY' ? (
        <ResumeProfileView profile={data.profile} section={section} />
      ) : null}
    </SectionFrame>
  );
}

/** Experience / education / skills of the default résumé, shown on the candidate profile page. */
export function CandidateProfileResumeSection({
  section,
  title,
}: {
  section: ProfileResumeSection;
  title: string;
}) {
  const t = useTranslations('resumeProfile');
  const { loading, data, error } = useResumeProfileResource<ResumeListItem[]>(
    '/api/resumes',
    'profile-section',
    t('loadError'),
  );

  if (loading)
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" aria-busy="true" />
        </CardContent>
      </Card>
    );
  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );

  const resume =
    data?.find((item) => item.isDefault && item.currentVersionId) ??
    data?.find((item) => item.currentVersionId);
  if (!resume?.currentVersionId)
    return (
      <PageEmptyState
        title={t('profileResumeEmptyTitle')}
        description={t('profileResumeEmptyDescription')}
        icon={<Files />}
      >
        <Button nativeButton={false} render={<Link href="/candidate/resumes" />}>
          {t('profileManageResumes')}
        </Button>
      </PageEmptyState>
    );

  return (
    <LoadedProfile
      resume={resume}
      versionId={resume.currentVersionId}
      section={section}
      title={title}
    />
  );
}
