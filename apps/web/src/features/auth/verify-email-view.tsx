'use client';

import Link from 'next/link';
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
import { verifyEmail } from '@/lib/api-client';

export function VerifyEmailView() {
  const token = useSearchParams().get('token');
  const [status, setStatus] = useState<'verifying' | 'verified' | 'error'>(
    token ? 'verifying' : 'error',
  );
  const [error, setError] = useState(token ? '' : 'Verification token is missing.');

  useEffect(() => {
    if (!token) return;
    let active = true;
    void verifyEmail(token).then(
      () => active && setStatus('verified'),
      (reason) => {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : 'Unable to verify email.');
        setStatus('error');
      },
    );
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-xl">
          <h1>Email verification</h1>
        </CardTitle>
        <CardDescription>Activate your HireSense account.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {status === 'verifying' ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner />
            Verifying email
          </div>
        ) : null}
        {status === 'verified' ? (
          <Alert>
            <AlertTitle>Email verified</AlertTitle>
            <AlertDescription>
              Your candidate account is active. You can sign in now.
            </AlertDescription>
          </Alert>
        ) : null}
        {status === 'error' ? (
          <Alert variant="destructive">
            <AlertTitle>Verification failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {status !== 'verifying' ? (
          <Button nativeButton={false} render={<Link href="/login" />}>
            Sign in
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
