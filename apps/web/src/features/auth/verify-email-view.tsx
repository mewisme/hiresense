'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Spinner } from '@hiresense/ui/components/spinner';
import { getUserFacingError, verifyEmail } from '@/lib/api-client';

export function VerifyEmailView() {
  const t = useTranslations('auth');
  const token = useSearchParams().get('token');
  const [status, setStatus] = useState<'verifying' | 'verified' | 'error'>(
    token ? 'verifying' : 'error',
  );
  const [error, setError] = useState(token ? '' : t('verificationTokenMissing'));

  useEffect(() => {
    if (!token) return;
    let active = true;
    void verifyEmail(token).then(
      () => active && setStatus('verified'),
      (reason) => {
        if (!active) return;
        setError(getUserFacingError(reason, t('unableVerifyEmail')));
        setStatus('error');
      },
    );
    return () => {
      active = false;
    };
  }, [t, token]);

  return (
    <Card className="mx-auto max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-display text-3xl">
          <h1>{t('verificationTitle')}</h1>
        </CardTitle>
        <CardDescription>{t('verificationDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {status === 'verifying' ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner />
            {t('verifyingEmail')}
          </div>
        ) : null}
        {status === 'verified' ? (
          <Alert>
            <AlertTitle>{t('emailVerified')}</AlertTitle>
            <AlertDescription>{t('emailVerifiedDescription')}</AlertDescription>
          </Alert>
        ) : null}
        {status === 'error' ? (
          <Alert variant="destructive">
            <AlertTitle>{t('verificationFailed')}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {status !== 'verifying' ? (
          <Button nativeButton={false} className="w-full" render={<Link href="/login" />}>
            {t('signIn')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
