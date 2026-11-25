'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { PhoneInput } from '@/components/reui/phone-input';
import type { RecruiterProfile } from '@/features/recruiter/types';
import {
  ApiError,
  apiRequest,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
} from '@/lib/api-client';

export function RecruiterProfileView() {
  const t = useTranslations('recruiter');
  const router = useRouter();
  const [profileState, setProfileState] = useState<'unknown' | 'existing' | 'missing'>('unknown');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          setLoading(false);
          return;
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(getUserFacingError(loadError, t('profileLoadError')));
          setLoading(false);
        }
        return;
      }
      try {
        const profile = await apiRequest<RecruiterProfile>('/api/recruiters/me');
        if (cancelled) return;
        setProfileState('existing');
        setFullName(profile.fullName);
        setPhone(profile.phone ?? '');
        setJobTitle(profile.jobTitle ?? '');
      } catch (loadError) {
        if (cancelled) return;
        if (loadError instanceof ApiError && loadError.status === 404) setProfileState('missing');
        else setError(getUserFacingError(loadError, t('profileLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (profileState === 'unknown') return;
    setSaving(true);
    setError(null);
    try {
      const profile = await apiRequest<RecruiterProfile>('/api/recruiters/me', {
        method: profileState === 'existing' ? 'PATCH' : 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim() || null,
          jobTitle: jobTitle.trim() || null,
        }),
      });
      setProfileState('existing');
      setFullName(profile.fullName);
      setPhone(profile.phone ?? '');
      setJobTitle(profile.jobTitle ?? '');
      toast.add({
        type: 'success',
        title: t('profileSavedTitle'),
        description: t('profileSavedDescription'),
      });
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('profileSaveError')));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-72" />
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader title={t('profileTitle')} description={t('profileDescription')} />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('profileSaveErrorTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <form onSubmit={(event) => void save(event)}>
        <Card>
          <CardHeader>
            <CardTitle>{t('profileInformation')}</CardTitle>
            <CardDescription>{t('profileInformationDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="fullName">{t('fullName')}</FieldLabel>
                  <Input
                    id="fullName"
                    required
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="jobTitle">{t('jobTitle')}</FieldLabel>
                  <Input
                    id="jobTitle"
                    value={jobTitle}
                    onChange={(event) => setJobTitle(event.target.value)}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="phone">{t('phone')}</FieldLabel>
                <PhoneInput
                  id="phone"
                  value={phone}
                  onChange={(value) => setPhone(value ?? '')}
                  className="max-w-sm"
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="justify-end border-t">
            <Button type="submit" disabled={saving || profileState === 'unknown'}>
              {saving ? (
                <>
                  <Spinner />
                  {t('saving')}
                </>
              ) : profileState === 'unknown' ? (
                t('profileUnavailable')
              ) : profileState === 'existing' ? (
                t('saveChanges')
              ) : (
                t('createProfile')
              )}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </div>
  );
}
