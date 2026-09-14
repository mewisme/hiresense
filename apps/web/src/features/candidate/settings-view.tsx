'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { PageEmptyState } from '@/components/page/page-empty-state';
import {
  CompanyProfileFields,
  createEmptyCompanyProfile,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type { CompanyProfileValue } from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole, refreshAuthSession } from '@/lib/api-client';

interface AccountSettings {
  id: string;
  email: string;
  emailVerified: boolean;
  roles: string[];
  recruiterRequest: {
    id: string;
    status: string;
    createdAt: string;
    company: {
      name: string;
      description: string;
      websiteUrl: string;
      headquartersAddress: string;
      companySizeMin: number;
      companySizeMax: number;
      industries: string[];
    } | null;
    approvedCompany: { id: string; name: string; slug: string } | null;
    reviewedAt: string | null;
    decisionReason: string | null;
  } | null;
}

export function SettingsView() {
  const t = useTranslations('settings');
  const common = useTranslations('common');
  const [account, setAccount] = useState<AccountSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [showRecruiterForm, setShowRecruiterForm] = useState(false);
  const [companyProfile, setCompanyProfile] =
    useState<CompanyProfileValue>(createEmptyCompanyProfile);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const value = await apiRequest<AccountSettings>('/api/account/me');
        if (value.roles.includes('RECRUITER') && !hasRole(getAuthSession(), 'RECRUITER')) {
          await refreshAuthSession();
        }
        if (active) setAccount(value);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : t('loadFailed'));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [t]);

  async function requestRecruiter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (companyProfile.industries.length === 0) {
      setError(t('industryRequired'));
      return;
    }
    setRequesting(true);
    setError(null);
    try {
      const recruiterRequest = await apiRequest<AccountSettings['recruiterRequest']>(
        '/api/account/recruiter-request',
        { method: 'POST', body: JSON.stringify(toCompanyProfilePayload(companyProfile)) },
      );
      setAccount((current) => (current ? { ...current, recruiterRequest } : current));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('requestFailed'));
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
    return <PageEmptyState title={t('unavailable')} description={error ?? t('loadFailed')} />;

  const recruiter = account.roles.includes('RECRUITER');
  const pendingRecruiter = account.recruiterRequest?.status === 'PENDING';
  const rejectedRecruiter = account.recruiterRequest?.status === 'REJECTED';

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('saveFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{t('account')}</CardTitle>
          <CardDescription>{t('accountDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{account.email}</span>
          <Badge variant={account.emailVerified ? 'secondary' : 'outline'}>
            {account.emailVerified ? t('emailVerified') : t('emailUnverified')}
          </Badge>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('language')}</CardTitle>
          <CardDescription>{t('languageDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <LocaleSwitcher />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('recruiterAccess')}</CardTitle>
          <CardDescription>{t('recruiterDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {recruiter ? (
            <div className="grid gap-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span>{t('recruiterActive')}</span>
                <Badge>{t('recruiterBadge')}</Badge>
              </div>
              {account.recruiterRequest?.approvedCompany ? (
                <div className="rounded-lg border p-4">
                  <div className="font-medium">{account.recruiterRequest.approvedCompany.name}</div>
                  <div className="text-muted-foreground">{t('recruiterWorkspaceApproved')}</div>
                </div>
              ) : null}
            </div>
          ) : pendingRecruiter ? (
            <div className="grid gap-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>{t('requestPending')}</span>
                <Badge variant="secondary">{t('pending')}</Badge>
              </div>
              {account.recruiterRequest?.company ? (
                <div className="grid gap-2 rounded-lg border p-4 text-sm">
                  <div className="font-medium">{account.recruiterRequest.company.name}</div>
                  <div className="text-muted-foreground">
                    {account.recruiterRequest.company.description}
                  </div>
                  <div>{account.recruiterRequest.company.websiteUrl}</div>
                  <div>{account.recruiterRequest.company.headquartersAddress}</div>
                  <div>
                    {account.recruiterRequest.company.companySizeMin}–
                    {account.recruiterRequest.company.companySizeMax} {t('employees')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {account.recruiterRequest.company.industries.map((industry) => (
                      <Badge key={industry} variant="outline">
                        {industry}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
              <div>
                <Button type="button" variant="outline" onClick={() => window.location.reload()}>
                  {t('refreshStatus')}
                </Button>
              </div>
            </div>
          ) : rejectedRecruiter && !showRecruiterForm ? (
            <div className="grid gap-4">
              <Alert variant="destructive">
                <AlertTitle>{t('requestRejected')}</AlertTitle>
                <AlertDescription>
                  {account.recruiterRequest?.decisionReason ?? t('noReviewReason')}
                </AlertDescription>
              </Alert>
              <div>
                <Button type="button" onClick={() => setShowRecruiterForm(true)}>
                  {t('requestAgain')}
                </Button>
              </div>
            </div>
          ) : showRecruiterForm ? (
            <form className="grid gap-5" onSubmit={requestRecruiter}>
              <CompanyProfileFields value={companyProfile} onChange={setCompanyProfile} required />
              <div className="flex justify-end gap-2 border-t pt-4">
                <Button type="button" variant="outline" onClick={() => setShowRecruiterForm(false)}>
                  {common('cancel')}
                </Button>
                <Button type="submit" disabled={requesting}>
                  {requesting ? (
                    <>
                      <Spinner />
                      {t('requesting')}
                    </>
                  ) : (
                    t('submitRequest')
                  )}
                </Button>
              </div>
            </form>
          ) : (
            <Button type="button" onClick={() => setShowRecruiterForm(true)}>
              {t('requestAccess')}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
