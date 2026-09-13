'use client';

import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@hiresense/ui/components/avatar';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldDescription, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { apiRequest, apiUpload, updateAuthUser } from '@/lib/api-client';

interface AccountSettings {
  id: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  roles: string[];
  recruiterRequest: { id: string; status: string; createdAt: string } | null;
}

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function SettingsView() {
  const [account, setAccount] = useState<AccountSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void apiRequest<AccountSettings>('/api/account/me')
      .then(
        (value) => {
          if (active) setAccount(value);
        },
        (reason) => {
          if (active)
            setError(reason instanceof Error ? reason.message : 'Unable to load account settings.');
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!AVATAR_TYPES.includes(file.type)) {
      setError('Avatar must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Avatar must not exceed 10 MB.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const result = await apiUpload<{ avatarUrl: string }>('/api/account/avatar', formData);
      setAccount((current) => (current ? { ...current, avatarUrl: result.avatarUrl } : current));
      updateAuthUser({ avatarUrl: result.avatarUrl });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to upload avatar.');
    } finally {
      setUploading(false);
    }
  }

  async function requestRecruiter() {
    setRequesting(true);
    setError(null);
    try {
      const recruiterRequest = await apiRequest<AccountSettings['recruiterRequest']>(
        '/api/account/recruiter-request',
        { method: 'POST' },
      );
      setAccount((current) => (current ? { ...current, recruiterRequest } : current));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to request recruiter access.');
    } finally {
      setRequesting(false);
    }
  }

  if (loading)
    return (
      <div className="grid gap-4">
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  if (!account)
    return (
      <Alert variant="destructive">
        <AlertTitle>Settings unavailable</AlertTitle>
        <AlertDescription>{error ?? 'Unable to load account settings.'}</AlertDescription>
      </Alert>
    );

  const initials = account.email.slice(0, 2).toUpperCase();
  const recruiter = account.roles.includes('RECRUITER');
  const pendingRecruiter = account.recruiterRequest?.status === 'PENDING';

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">Manage account identity and access.</p>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to save settings</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>
            Your avatar is stored as one Discord attachment and served directly from its CDN URL.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
          <Avatar size="lg" className="size-20">
            {account.avatarUrl ? (
              <AvatarImage src={account.avatarUrl} alt="Account avatar" />
            ) : null}
            <AvatarFallback className="text-lg">{initials}</AvatarFallback>
          </Avatar>
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{account.email}</span>
              <Badge variant={account.emailVerified ? 'secondary' : 'outline'}>
                {account.emailVerified ? 'Email verified' : 'Email unverified'}
              </Badge>
            </div>
            <Field>
              <FieldLabel htmlFor="avatar">Avatar</FieldLabel>
              <Input
                id="avatar"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploading}
                onChange={uploadAvatar}
              />
              <FieldDescription>
                JPEG, PNG, or WebP. Maximum 10 MB. Upload is not chunked.
              </FieldDescription>
            </Field>
            {uploading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                Uploading avatar
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recruiter access</CardTitle>
          <CardDescription>
            Candidate is the default account type. Request recruiter access when you need hiring
            tools.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            {recruiter
              ? 'Recruiter access is active.'
              : pendingRecruiter
                ? 'Recruiter access request is pending.'
                : 'Your account currently has candidate access.'}
          </div>
          {recruiter ? (
            <Badge>Recruiter</Badge>
          ) : pendingRecruiter ? (
            <Badge variant="secondary">Pending</Badge>
          ) : (
            <Button onClick={requestRecruiter} disabled={requesting}>
              {requesting ? (
                <>
                  <Spinner />
                  Requesting
                </>
              ) : (
                'Request recruiter access'
              )}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
