'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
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
import { getUserFacingError, requestPasswordReset } from '@/lib/api-client';

export function ForgotPasswordView() {
  const t = useTranslations('auth');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'ready' | 'submitting' | 'sent'>('ready');
  const [error, setError] = useState('');

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'submitting') return;
    setStatus('submitting');
    setError('');
    try {
      await requestPasswordReset(email.trim());
      setStatus('sent');
    } catch (reason) {
      setError(getUserFacingError(reason, t('unableSendResetLink')));
      setStatus('ready');
    }
  }

  return (
    <Card className="mx-auto max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-display text-3xl">
          <h1>{t('forgotPasswordTitle')}</h1>
        </CardTitle>
        <CardDescription>{t('forgotPasswordDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {status === 'sent' ? (
          <Alert>
            <AlertTitle>{t('resetLinkSentTitle')}</AlertTitle>
            <AlertDescription>{t('resetLinkSentDescription')}</AlertDescription>
          </Alert>
        ) : (
          <form onSubmit={onSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="forgot-email">{t('email')}</FieldLabel>
                <Input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  placeholder={t('emailPlaceholder')}
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
              {error ? (
                <Alert variant="destructive">
                  <AlertTitle>{t('unableSendResetLink')}</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Field>
                <Button type="submit" className="w-full" disabled={status === 'submitting'}>
                  {status === 'submitting' ? (
                    <>
                      <Spinner />
                      {t('sending')}
                    </>
                  ) : (
                    t('sendResetLink')
                  )}
                </Button>
              </Field>
            </FieldGroup>
          </form>
        )}
        <Button
          nativeButton={false}
          variant={status === 'sent' ? 'default' : 'ghost'}
          className="w-full"
          render={<Link href="/login" />}
        >
          {t('backToSignIn')}
        </Button>
      </CardContent>
    </Card>
  );
}
