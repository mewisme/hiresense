'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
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
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import {
  CompanyProfileFields,
  createEmptyCompanyProfile,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type { CompanyDetail, CompanyProfileValue } from '@/features/recruiter/types';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

export function CompanyCreateView() {
  const t = useTranslations('recruiter');
  const router = useRouter();
  const [profile, setProfile] = useState<CompanyProfileValue>(createEmptyCompanyProfile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createCompany(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const company = await apiRequest<CompanyDetail>('/api/companies', {
        method: 'POST',
        body: JSON.stringify(toCompanyProfilePayload(profile)),
      });
      toast.add({
        type: 'success',
        title: t('companyCreatedTitle'),
        description: t('companyCreatedDescription'),
      });
      router.push(`/recruiter/companies/${company.id}`);
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('companyCreateError')));
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={t('createCompany')}
        description={t('createCompanyDescription')}
        action={
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href="/recruiter/companies" />}
          >
            <ArrowLeft />
            {t('backToCompanies')}
          </Button>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('companyActionFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <form onSubmit={(event) => void createCompany(event)}>
        <Card>
          <CardHeader>
            <CardTitle>{t('createCompany')}</CardTitle>
            <CardDescription>{t('createCompanyDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <CompanyProfileFields value={profile} onChange={setProfile} />
          </CardContent>
          <CardFooter className="justify-end gap-2 border-t">
            <Button
              nativeButton={false}
              type="button"
              variant="outline"
              render={<Link href="/recruiter/companies" />}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Spinner />
                  {t('creating')}
                </>
              ) : (
                t('createCompany')
              )}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </div>
  );
}
