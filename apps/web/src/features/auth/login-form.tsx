'use client';

import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';
import {
  hasRole,
  login,
  register,
  resendEmailVerification,
  type AuthSession,
} from '@/lib/api-client';

type AuthMode = 'login' | 'register';

function getDefaultMode(value: string | null): AuthMode {
  return value === 'register' ? 'register' : 'login';
}

export function LoginForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [mode, setMode] = useState<AuthMode>(() => getDefaultMode(searchParams.get('mode')));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [registrationEmailSent, setRegistrationEmailSent] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function redirectAfterAuth(session: AuthSession) {
    const returnTo = searchParams.get('returnTo');
    if (returnTo?.startsWith('/') && !returnTo.startsWith('//')) {
      router.push(returnTo);
      return;
    }
    if (hasRole(session, 'ADMIN')) router.push('/admin');
    else if (hasRole(session, 'CANDIDATE')) router.push('/candidate');
    else if (hasRole(session, 'RECRUITER')) router.push('/recruiter');
    else router.push('/');
  }

  function changeMode(nextMode: string) {
    const next = getDefaultMode(nextMode);
    setMode(next);
    setError(null);
    setPendingEmail(null);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'register') params.set('mode', 'register');
    else params.delete('mode');
    const query = params.toString();
    router.replace(query ? `/login?${query}` : '/login', { scroll: false });
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'register' && password !== confirmPassword) {
      setError(t('passwordsDoNotMatch'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'register') {
        const result = await register(email, password);
        setPendingEmail(result.email);
        setRegistrationEmailSent(result.emailSent);
        return;
      }
      redirectAfterAuth(await login(email, password));
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : t('unableContinue'));
    } finally {
      setSubmitting(false);
    }
  }

  async function resend() {
    if (!pendingEmail) return;
    setResending(true);
    setError(null);
    try {
      await resendEmailVerification(pendingEmail);
      setResent(true);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : t('unableResendVerification'));
    } finally {
      setResending(false);
    }
  }

  if (pendingEmail) {
    return (
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">
            <h1>{t('checkEmail')}</h1>
          </CardTitle>
          <CardDescription>{t('verifyBeforeSignIn', { email: pendingEmail })}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {!registrationEmailSent ? (
            <Alert variant="destructive">
              <AlertTitle>{t('verificationNotDelivered')}</AlertTitle>
              <AlertDescription>{t('verificationNotDeliveredDescription')}</AlertDescription>
            </Alert>
          ) : null}
          {resent ? (
            <Alert>
              <AlertTitle>{t('verificationSent')}</AlertTitle>
              <AlertDescription>{t('verificationSentDescription')}</AlertDescription>
            </Alert>
          ) : null}
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>{t('unableResend')}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <Button onClick={() => changeMode('login')}>{t('backToSignIn')}</Button>
          <Button variant="outline" onClick={resend} disabled={resending}>
            {resending ? (
              <>
                <Spinner />
                {t('sending')}
              </>
            ) : (
              t('resendVerification')
            )}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-xl">
          <h1>{t('openHireSense')}</h1>
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={mode} onValueChange={changeMode}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="login">{t('signIn')}</TabsTrigger>
            <TabsTrigger value="register">{t('createAccount')}</TabsTrigger>
          </TabsList>
          <TabsContent value={mode} className="pt-4">
            <form onSubmit={onSubmit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email">{t('email')}</FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder={t('emailPlaceholder')}
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="password">{t('password')}</FieldLabel>
                  <Input
                    id="password"
                    type="password"
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    minLength={mode === 'register' ? 12 : undefined}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </Field>
                {mode === 'register' ? (
                  <Field>
                    <FieldLabel htmlFor="confirm-password">{t('confirmPassword')}</FieldLabel>
                    <Input
                      id="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      required
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                    />
                  </Field>
                ) : null}
                {error ? (
                  <Alert variant="destructive">
                    <AlertTitle>
                      {mode === 'register' ? t('unableCreateAccount') : t('unableSignIn')}
                    </AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <Field>
                  <Button type="submit" disabled={!mounted || submitting} className="w-full">
                    {submitting ? (
                      <>
                        <Spinner />
                        {mode === 'register' ? t('creatingAccount') : t('signingIn')}
                      </>
                    ) : mode === 'register' ? (
                      t('createAccount')
                    ) : (
                      t('signIn')
                    )}
                  </Button>
                </Field>
              </FieldGroup>
            </form>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
