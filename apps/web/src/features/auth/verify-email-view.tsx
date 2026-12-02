'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Spinner } from '@hiresense/ui/components/spinner';
import { ApiError, getUserFacingError, verifyEmail } from '@/lib/api-client';

const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

export function VerifyEmailView() {
  const t = useTranslations('auth');
  const token = useSearchParams().get('token');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState<'ready' | 'submitting' | 'verified' | 'error'>(
    token ? 'ready' : 'error',
  );
  const [error, setError] = useState(token ? '' : t('verificationTokenMissing'));

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || status === 'submitting') return;
    if (password !== confirmPassword) {
      setStatus('ready');
      setError(t('passwordsDoNotMatch'));
      return;
    }
    setStatus('submitting');
    setError('');
    try {
      await verifyEmail(token, password);
      setPassword('');
      setConfirmPassword('');
      setStatus('verified');
    } catch (reason) {
      setError(getUserFacingError(reason, t('unableVerifyEmail')));
      // An invalid/expired/used link is final; anything else leaves the form to retry.
      setStatus(reason instanceof ApiError && reason.status === 400 ? 'error' : 'ready');
    }
  }

  const showForm = token !== null && (status === 'ready' || status === 'submitting');
  const showFormError = token !== null && status === 'ready' && error !== '';

  return (
    <Card className="mx-auto max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-display text-3xl">
          <h1>{t('verificationTitle')}</h1>
        </CardTitle>
        <CardDescription>{t('verificationDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {showForm ? (
          <form onSubmit={onSubmit}>
            <FieldGroup>
              <p className="text-sm text-muted-foreground">{t('verifySetPasswordHelp')}</p>
              <Field>
                <FieldLabel htmlFor="verify-password">{t('newPassword')}</FieldLabel>
                <Input
                  id="verify-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN}
                  maxLength={PASSWORD_MAX}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="verify-confirm-password">{t('confirmPassword')}</FieldLabel>
                <Input
                  id="verify-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN}
                  maxLength={PASSWORD_MAX}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </Field>
              {showFormError ? (
                <Alert variant="destructive">
                  <AlertTitle>{t('verificationFailed')}</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Field>
                <Button type="submit" className="w-full" disabled={status === 'submitting'}>
                  {status === 'submitting' ? (
                    <>
                      <Spinner />
                      {t('verifyingEmail')}
                    </>
                  ) : (
                    t('verifyAndSetPassword')
                  )}
                </Button>
              </Field>
            </FieldGroup>
          </form>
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
        {status === 'verified' || status === 'error' ? (
          <Button nativeButton={false} className="w-full" render={<Link href="/login" />}>
            {t('signIn')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
