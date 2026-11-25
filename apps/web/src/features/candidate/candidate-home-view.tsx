'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  Bookmark,
  BriefcaseBusiness,
  FileCheck2,
  Files,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Frame, FramePanel, FrameHeader, FrameTitle } from '@/components/reui/frame';
import { MetricCard } from '@/components/page/metric-card';
import { StatusBadge } from '@/components/page/status-badge';
import { PageHeader } from '@/components/page/page-header';
import type { CandidateApplicationsResponse } from '@hiresense/types';
import type {
  CandidateProfile,
  ResumeListItem,
  SavedJobListItem,
} from '@/features/candidate/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import {
  ApiError,
  apiRequest,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';

export function CandidateHomeView() {
  const t = useTranslations('candidate');
  const format = useAppFormatters();
  const router = useRouter();
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [applicationTotal, setApplicationTotal] = useState(0);
  const [resumes, setResumes] = useState<ResumeListItem[]>([]);
  const [savedJobs, setSavedJobs] = useState<SavedJobListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        const [nextProfile, nextApplications, nextResumes, nextSavedJobs] = await Promise.all([
          apiRequest<CandidateProfile>('/api/candidates/me').catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
          apiRequest<CandidateApplicationsResponse>(
            '/api/candidates/me/applications?limit=20',
          ).catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
          apiRequest<ResumeListItem[]>('/api/resumes').catch((err) => {
            if (err instanceof ApiError && err.status === 404) return [];
            throw err;
          }),
          apiRequest<SavedJobListItem[]>('/api/candidates/me/saved-jobs').catch((err) => {
            if (err instanceof ApiError && err.status === 404) return [];
            throw err;
          }),
        ]);
        if (cancelled) return;
        setProfile(nextProfile);
        setApplicationTotal(nextApplications?.summary.all ?? 0);
        setResumes(nextResumes);
        setSavedJobs(nextSavedJobs);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('homeLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const continueDescription =
    resumes.length === 0
      ? t('homeContinueNoResume')
      : applicationTotal === 0
        ? t('homeContinueNoApplications')
        : t('homeContinueHasApplications');
  const continueHref =
    resumes.length === 0
      ? '/candidate/resumes'
      : applicationTotal === 0
        ? '/jobs'
        : '/candidate/applications';

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-96 max-w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="h-48" />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif
        title={
          profile ? t('homeWelcome', { name: profile.fullName }) : t('homeCompleteProfileTitle')
        }
        description={t('homeDescription')}
        action={
          <Button nativeButton={false} render={<Link href="/jobs" />}>
            <BriefcaseBusiness />
            {t('browseJobs')}
          </Button>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('homeWorkspaceErrorTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {!profile ? (
        <Alert>
          <UserRound />
          <AlertTitle>{t('homeProfileNotReadyTitle')}</AlertTitle>
          <AlertDescription>
            {t('homeProfileNotReadyText')}{' '}
            <Link href="/candidate/profile" className="underline underline-offset-4">
              {t('homeCreateProfile')}
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label={t('homeStatProfile')}
          value={profile ? t('homeReady') : t('homeMissing')}
          hint={
            <StatusBadge
              status={profile ? 'ACTIVE' : 'DRAFT'}
              label={profile ? t('homeComplete') : t('homeActionNeeded')}
            />
          }
          icon={UserRound}
          href="/candidate/profile"
        />
        <MetricCard
          label={t('homeStatResumes')}
          value={format.number(resumes.length)}
          icon={Files}
          href="/candidate/resumes"
        />
        <MetricCard
          label={t('homeStatApplications')}
          value={format.number(applicationTotal)}
          icon={FileCheck2}
          href="/candidate/applications"
        />
        <MetricCard
          label={t('homeStatSavedJobs')}
          value={format.number(savedJobs.length)}
          icon={Bookmark}
          href="/candidate/saved-jobs"
        />
      </div>

      <Frame>
        <FrameHeader>
          <FrameTitle>{t('homeContinueTitle')}</FrameTitle>
        </FrameHeader>
        <FramePanel className="p-0">
          <ItemGroup>
            <Item>
              <ItemContent>
                <ItemTitle>{continueDescription}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<Link href={continueHref} />}
                >
                  {t('homeContinue')}
                  <ArrowRight data-icon="inline-end" />
                </Button>
              </ItemActions>
            </Item>
            <ItemSeparator />
            <Item>
              <ItemContent>
                <ItemTitle>{t('homeDiscoveryTitle')}</ItemTitle>
                <ItemDescription>{t('homeDiscoveryDescription')}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button nativeButton={false} render={<Link href="/candidate/recommendations" />}>
                  <Sparkles data-icon="inline-start" />
                  {t('homeRecommendations')}
                </Button>
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<Link href="/candidate/saved-jobs" />}
                >
                  <Bookmark data-icon="inline-start" />
                  {t('homeStatSavedJobs')}
                </Button>
              </ItemActions>
            </Item>
          </ItemGroup>
        </FramePanel>
      </Frame>
    </div>
  );
}
