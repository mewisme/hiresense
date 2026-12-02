'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { ApiError, getUserFacingError, resetPassword } from '@/lib/api-client';

const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

export function ResetPasswordView() {
  const t = useTranslations('auth');
  const router = useRouter();
  const token = useSearchParams().get('token');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState<'ready' | 'submitting' | 'invalid'>(
    token ? 'ready' : 'invalid',
  );
  const [error, setError] = useState('');

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || status === 'submitting') return;
    if (password !== confirmPassword) {
      setError(t('passwordsDoNotMatch'));
      return;
    }
    setStatus('submitting');
    setError('');
    try {
      await resetPassword(token, password);
      router.replace('/login?reset=success');
    } catch (reason) {
      // An invalid/expired/used link is final; anything else (rate limit, outage) can retry.
      if (reason instanceof ApiError && reason.status === 400) {
        setStatus('invalid');
        return;
      }
      setError(getUserFacingError(reason, t('unableResetPassword')));
      setStatus('ready');
    }
  }

  return (
    <Card className="mx-auto max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-display text-3xl">
          <h1>{t('resetPasswordTitle')}</h1>
        </CardTitle>
        <CardDescription>{t('resetPasswordDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {status === 'invalid' ? (
          <>
            <Alert variant="destructive">
              <AlertTitle>{t('resetLinkInvalidTitle')}</AlertTitle>
              <AlertDescription>
                {token ? t('resetLinkInvalidDescription') : t('resetTokenMissing')}
              </AlertDescription>
            </Alert>
            <Button
              nativeButton={false}
              className="w-full"
              render={<Link href="/forgot-password" />}
            >
              {t('requestNewResetLink')}
            </Button>
          </>
        ) : (
          <form onSubmit={onSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="reset-password">{t('newPassword')}</FieldLabel>
                <Input
                  id="reset-password"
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
                <FieldLabel htmlFor="reset-confirm-password">{t('confirmPassword')}</FieldLabel>
                <Input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN}
                  maxLength={PASSWORD_MAX}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </Field>
              {error ? (
                <Alert variant="destructive">
                  <AlertTitle>{t('unableResetPassword')}</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Field>
                <Button type="submit" className="w-full" disabled={status === 'submitting'}>
                  {status === 'submitting' ? (
                    <>
                      <Spinner />
                      {t('resettingPassword')}
                    </>
                  ) : (
                    t('resetPassword')
                  )}
                </Button>
              </Field>
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
