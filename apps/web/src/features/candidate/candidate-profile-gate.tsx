'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { UserRound } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { ApiError, apiRequest, getUserFacingError } from '@/lib/api-client';

type ProfileStatus = 'checking' | 'ready' | 'missing' | 'unavailable';
type ProfileOutcome = {
  attempt: number;
  status: Exclude<ProfileStatus, 'checking'>;
  error: string | null;
};

export function CandidateProfileGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations('candidate');
  const tCommon = useTranslations('common');
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<ProfileOutcome | null>(null);
  const current = outcome?.attempt === attempt ? outcome : null;
  const status: ProfileStatus = current?.status ?? 'checking';
  const error = current?.error ?? null;

  useEffect(() => {
    let active = true;
    void apiRequest('/api/candidates/me')
      .then(() => {
        if (active) setOutcome({ attempt, status: 'ready', error: null });
      })
      .catch((failure: unknown) => {
        if (!active) return;
        if (failure instanceof ApiError && failure.status === 404) {
          setOutcome({ attempt, status: 'missing', error: null });
        } else {
          setOutcome({
            attempt,
            status: 'unavailable',
            error: getUserFacingError(failure, t('businessProfileUnavailableDescription')),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [attempt, t]);

  if (status === 'ready') return children;
  if (status === 'checking')
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label={tCommon('loading')}>
        <Skeleton className="h-10 w-64 max-w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (status === 'missing')
    return (
      <PageEmptyState
        title={t('businessProfileRequiredTitle')}
        description={t('businessProfileRequiredDescription')}
        icon={<UserRound />}
      >
        <Button nativeButton={false} render={<Link href="/candidate/profile" />}>
          {t('profileCreate')}
        </Button>
      </PageEmptyState>
    );
  return (
    <PageEmptyState
      title={t('businessProfileUnavailableTitle')}
      description={error ?? t('businessProfileUnavailableDescription')}
    >
      <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
        {tCommon('retry')}
      </Button>
    </PageEmptyState>
  );
}
