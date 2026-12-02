'use client';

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
import { changePassword, getUserFacingError } from '@/lib/api-client';

const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;

export function ChangePasswordForm() {
  const t = useTranslations('auth');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState<'ready' | 'submitting' | 'changed'>('ready');
  const [error, setError] = useState('');

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'submitting') return;
    if (newPassword !== confirmPassword) {
      setStatus('ready');
      setError(t('passwordsDoNotMatch'));
      return;
    }
    setStatus('submitting');
    setError('');
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setStatus('changed');
    } catch (reason) {
      setError(getUserFacingError(reason, t('unableChangePassword')));
      setStatus('ready');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('changePasswordTitle')}</CardTitle>
        <CardDescription>{t('changePasswordDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="change-current-password">{t('currentPassword')}</FieldLabel>
              <Input
                id="change-current-password"
                type="password"
                autoComplete="current-password"
                maxLength={PASSWORD_MAX}
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-new-password">{t('newPassword')}</FieldLabel>
              <Input
                id="change-new-password"
                type="password"
                autoComplete="new-password"
                minLength={PASSWORD_MIN}
                maxLength={PASSWORD_MAX}
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-confirm-password">{t('confirmPassword')}</FieldLabel>
              <Input
                id="change-confirm-password"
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
                <AlertTitle>{t('unableChangePassword')}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            {status === 'changed' ? (
              <Alert>
                <AlertTitle>{t('passwordChangedTitle')}</AlertTitle>
                <AlertDescription>{t('passwordChangedDescription')}</AlertDescription>
              </Alert>
            ) : null}
            <Field>
              <Button type="submit" disabled={status === 'submitting'}>
                {status === 'submitting' ? (
                  <>
                    <Spinner />
                    {t('changingPassword')}
                  </>
                ) : (
                  t('changePassword')
                )}
              </Button>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
