'use client';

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';
import {
  hasRole,
  login,
  register,
  type AuthSession,
  type RegistrationRole,
} from '@/lib/api-client';

type AuthMode = 'login' | 'register';

function getDefaultMode(value: string | null): AuthMode {
  return value === 'register' ? 'register' : 'login';
}

export function LoginForm() {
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
  const [role, setRole] = useState<RegistrationRole>('CANDIDATE');
  const [submitting, setSubmitting] = useState(false);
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
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'register') params.set('mode', 'register');
    else params.delete('mode');
    const query = params.toString();
    router.replace(query ? `/login?${query}` : '/login', { scroll: false });
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'register' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const session =
        mode === 'register' ? await register(email, password, role) : await login(email, password);
      redirectAfterAuth(session);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Unable to continue.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-xl">
          <h1>Open HireSense</h1>
        </CardTitle>
        <CardDescription>Sign in or create an account to access your workspace.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={mode} onValueChange={changeMode}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="login">Sign in</TabsTrigger>
            <TabsTrigger value="register">Create account</TabsTrigger>
          </TabsList>
          <TabsContent value={mode} className="pt-4">
            <form onSubmit={onSubmit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email">Email</FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </Field>
                {mode === 'register' ? (
                  <Field>
                    <FieldLabel htmlFor="role">Account type</FieldLabel>
                    <Select
                      value={role}
                      onValueChange={(value) => setRole(value as RegistrationRole)}
                    >
                      <SelectTrigger id="role" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CANDIDATE">Candidate</SelectItem>
                        <SelectItem value="RECRUITER">Recruiter</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="password">Password</FieldLabel>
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
                    <FieldLabel htmlFor="confirm-password">Confirm password</FieldLabel>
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
                      {mode === 'register' ? 'Unable to create account' : 'Unable to sign in'}
                    </AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <Field>
                  <Button type="submit" disabled={!mounted || submitting} className="w-full">
                    {submitting ? (
                      <>
                        <Spinner />
                        {mode === 'register' ? 'Creating account' : 'Signing in'}
                      </>
                    ) : mode === 'register' ? (
                      'Create account'
                    ) : (
                      'Sign in'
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
