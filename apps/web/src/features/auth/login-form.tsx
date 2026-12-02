'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import type { VerificationWatch } from '@hiresense/types';
import { useEffect, useState, useSyncExternalStore } from 'react';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { resolveWorkspaceReturnPath } from '@/lib/workspace-navigation';
import { useEmailVerificationWatch } from '@/lib/realtime/use-email-verification-watch';
import { detectMailProvider } from './mail-provider';
import {
  ApiError,
  getDevAccounts,
  getUserFacingError,
  login,
  register,
  resendEmailVerification,
  type AuthSession,
  type DevAccount,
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
  const [registerConflict, setRegisterConflict] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [registrationEmailSent, setRegistrationEmailSent] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devAccounts, setDevAccounts] = useState<DevAccount[]>([]);
  const [verificationWatch, setVerificationWatch] = useState<VerificationWatch | null>(null);
  const [verifiedNotice, setVerifiedNotice] = useState(false);
  const resetNotice = searchParams.get('reset') === 'success';

  useEffect(() => {
    getDevAccounts().then(setDevAccounts);
  }, []);

  function redirectAfterAuth(session: AuthSession) {
    router.push(
      resolveWorkspaceReturnPath(session.user.workspaces ?? [], searchParams.get('returnTo')),
    );
  }

  function changeMode(nextMode: string) {
    const next = getDefaultMode(nextMode);
    setMode(next);
    setError(null);
    setPendingEmail(null);
    setVerificationWatch(null);
    setVerifiedNotice(false);
    setRegisterConflict(false);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'register') params.set('mode', 'register');
    else params.delete('mode');
    const query = params.toString();
    router.replace(query ? `/login?${query}` : '/login', { scroll: false });
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setVerifiedNotice(false);
    setError(null);
    try {
      if (mode === 'register') {
        setRegisterConflict(false);
        const result = await register(email);
        setVerificationWatch(result.verificationWatch ?? null);
        setPendingEmail(result.email);
        setRegistrationEmailSent(result.emailSent);
        return;
      }
      redirectAfterAuth(await login(email, password));
    } catch (authError) {
      if (mode === 'register' && authError instanceof ApiError && authError.status === 409) {
        setRegisterConflict(true);
      }
      setError(getUserFacingError(authError, t('unableContinue')));
    } finally {
      setSubmitting(false);
    }
  }

  async function resendForExisting() {
    const target = email.trim();
    if (!target) return;
    setResending(true);
    setError(null);
    try {
      await resendEmailVerification(target);
      setRegisterConflict(false);
      setVerificationWatch(null);
      setPendingEmail(target);
      setRegistrationEmailSent(true);
      setResent(true);
    } catch (sendError) {
      setError(getUserFacingError(sendError, t('unableResendVerification')));
    } finally {
      setResending(false);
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
      setError(getUserFacingError(sendError, t('unableResendVerification')));
    } finally {
      setResending(false);
    }
  }

  const mailProvider = pendingEmail ? detectMailProvider(pendingEmail) : null;

  // The capability lives only in memory on the pending screen; verification elsewhere returns
  // the user to sign-in with their email kept. No automatic login or redirect.
  useEmailVerificationWatch({
    watch: pendingEmail ? verificationWatch : null,
    onVerified: () => {
      changeMode('login');
      setPassword('');
      setVerifiedNotice(true);
    },
  });

  if (pendingEmail) {
    return (
      <Card className="mx-auto max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-display text-3xl">
            <h1>{t('checkEmail')}</h1>
          </CardTitle>
          <CardDescription>{t('verifyBeforeSignIn', { email: pendingEmail })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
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
          {mailProvider ? (
            <Button
              nativeButton={false}
              className="w-full"
              render={<a href={mailProvider.url} target="_blank" rel="noopener noreferrer" />}
            >
              {t('openMailbox', { provider: mailProvider.name })}
            </Button>
          ) : null}
          <Button
            variant={mailProvider ? 'outline' : 'default'}
            className="w-full"
            onClick={() => changeMode('login')}
          >
            {t('backToSignIn')}
          </Button>
          <Button variant="outline" className="w-full" onClick={resend} disabled={resending}>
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
    <Card className="mx-auto max-w-sm">
      <CardHeader className="text-center">
        <CardTitle className="text-display text-3xl">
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
                {mode === 'login' && devAccounts.length > 0 ? (
                  <Field>
                    <FieldLabel htmlFor="seed-account">{t('seedAccount')}</FieldLabel>
                    <Select
                      value=""
                      onValueChange={(value) => {
                        const account = devAccounts.find((item) => item.email === value);
                        if (!account) return;
                        setEmail(account.email);
                        setPassword(account.password);
                        setError(null);
                      }}
                    >
                      <SelectTrigger id="seed-account" className="w-full">
                        <SelectValue placeholder={t('seedAccountPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {devAccounts.map((account) => (
                          <SelectItem key={account.email} value={account.email}>
                            {account.email} · {account.role}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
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
                {mode === 'login' ? (
                  <Field>
                    <FieldLabel htmlFor="password">{t('password')}</FieldLabel>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <Link
                      href="/forgot-password"
                      className="self-end text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {t('forgotPassword')}
                    </Link>
                  </Field>
                ) : (
                  <p className="text-sm text-muted-foreground">{t('registerPasswordLater')}</p>
                )}
                {mode === 'login' && resetNotice ? (
                  <Alert>
                    <AlertTitle>{t('passwordResetTitle')}</AlertTitle>
                    <AlertDescription>{t('passwordResetDescription')}</AlertDescription>
                  </Alert>
                ) : null}
                {mode === 'login' && verifiedNotice ? (
                  <Alert>
                    <AlertTitle>{t('emailVerifiedTitle')}</AlertTitle>
                    <AlertDescription>{t('emailVerifiedDescription')}</AlertDescription>
                  </Alert>
                ) : null}
                {error ? (
                  <Alert variant="destructive">
                    <AlertTitle>
                      {mode === 'register' ? t('unableCreateAccount') : t('unableSignIn')}
                    </AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                {mode === 'register' && registerConflict ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-8 w-full whitespace-normal py-2 text-center"
                    onClick={resendForExisting}
                    disabled={resending}
                  >
                    {resending ? (
                      <>
                        <Spinner />
                        {t('sending')}
                      </>
                    ) : (
                      t('resendForExisting')
                    )}
                  </Button>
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
