'use client';

import { useEffect, useState } from 'react';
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
        if (active)
          setError(reason instanceof Error ? reason.message : 'Unable to load account settings.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function requestRecruiter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (companyProfile.industries.length === 0) {
      setError('Add at least one company industry.');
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
      <PageEmptyState
        title="Settings unavailable"
        description={error ?? 'Unable to load account settings.'}
      />
    );

  const recruiter = account.roles.includes('RECRUITER');
  const pendingRecruiter = account.recruiterRequest?.status === 'PENDING';
  const rejectedRecruiter = account.recruiterRequest?.status === 'REJECTED';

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
          <CardDescription>Account identity and email verification status.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{account.email}</span>
          <Badge variant={account.emailVerified ? 'secondary' : 'outline'}>
            {account.emailVerified ? 'Email verified' : 'Email unverified'}
          </Badge>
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
        <CardContent>
          {recruiter ? (
            <div className="grid gap-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span>Recruiter access is active.</span>
                <Badge>Recruiter</Badge>
              </div>
              {account.recruiterRequest?.approvedCompany ? (
                <div className="rounded-lg border p-4">
                  <div className="font-medium">{account.recruiterRequest.approvedCompany.name}</div>
                  <div className="text-muted-foreground">
                    Recruiter workspace access was approved for this company.
                  </div>
                </div>
              ) : null}
            </div>
          ) : pendingRecruiter ? (
            <div className="grid gap-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>Recruiter access request is pending.</span>
                <Badge variant="secondary">Pending</Badge>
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
                    {account.recruiterRequest.company.companySizeMax} employees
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
                  Refresh request status
                </Button>
              </div>
            </div>
          ) : rejectedRecruiter && !showRecruiterForm ? (
            <div className="grid gap-4">
              <Alert variant="destructive">
                <AlertTitle>Recruiter access request was rejected</AlertTitle>
                <AlertDescription>
                  {account.recruiterRequest?.decisionReason ?? 'No review reason was provided.'}
                </AlertDescription>
              </Alert>
              <div>
                <Button type="button" onClick={() => setShowRecruiterForm(true)}>
                  Request recruiter access again
                </Button>
              </div>
            </div>
          ) : showRecruiterForm ? (
            <form className="grid gap-5" onSubmit={requestRecruiter}>
              <CompanyProfileFields value={companyProfile} onChange={setCompanyProfile} required />
              <div className="flex justify-end gap-2 border-t pt-4">
                <Button type="button" variant="outline" onClick={() => setShowRecruiterForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={requesting}>
                  {requesting ? (
                    <>
                      <Spinner />
                      Requesting
                    </>
                  ) : (
                    'Submit recruiter request'
                  )}
                </Button>
              </div>
            </form>
          ) : (
            <Button type="button" onClick={() => setShowRecruiterForm(true)}>
              Request recruiter access
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
