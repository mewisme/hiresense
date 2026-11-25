'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Pencil, Plus } from 'lucide-react';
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
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Tabs, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';
import { toast } from '@hiresense/ui/components/toast';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import { Frame, FramePanel } from '@/components/reui/frame';
import {
  CompanyProfileFields,
  companyProfileFromDetail,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type {
  CompanyDetail,
  CompanyAccessDetail,
  CompanyProfileValue,
  ManagedJobListItem,
} from '@/features/recruiter/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';
import { sanitizeExternalUrl } from '@/lib/safe-url';

export function CompanyHubView({ companyId }: { companyId: string }) {
  const t = useTranslations('recruiter');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const [company, setCompany] = useState<CompanyDetail | null>(null);
  const [access, setAccess] = useState<CompanyAccessDetail | null>(null);
  const [profile, setProfile] = useState<CompanyProfileValue | null>(null);
  const [jobs, setJobs] = useState<ManagedJobListItem[]>([]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          return;
        }
        const [companyResult, nextJobs] = await Promise.all([
          apiRequest<CompanyAccessDetail>(`/api/companies/${companyId}`),
          apiRequest<ManagedJobListItem[]>(`/api/companies/${companyId}/jobs`),
        ]);
        if (cancelled) return;
        setCompany(companyResult.company);
        setAccess(companyResult);
        setProfile(companyProfileFromDetail(companyResult.company));
        setJobs(nextJobs);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('companyLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, reloadKey, router, t]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!profile || !access?.permissions.canManageCompany) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiRequest<CompanyDetail>(`/api/companies/${companyId}`, {
        method: 'PATCH',
        body: JSON.stringify(toCompanyProfilePayload(profile)),
      });
      setCompany(updated);
      setProfile(companyProfileFromDetail(updated));
      setEditing(false);
      toast.add({
        type: 'success',
        title: t('companyUpdatedTitle'),
        description: t('companyUpdatedDescription'),
      });
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('companyUpdateError')));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-10 w-96 max-w-full" />
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    );

  if (!company || !profile || !access)
    return (
      <PageEmptyState
        title={t('companyLoadErrorTitle')}
        description={error ?? t('companyUnavailable')}
      >
        <Button
          variant="outline"
          onClick={() => {
            setLoading(true);
            setError(null);
            setReloadKey((value) => value + 1);
          }}
        >
          {tCommon('retry')}
        </Button>
      </PageEmptyState>
    );

  const canEdit = access.permissions.canManageCompany;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={company.name}
        description={t('companyHubDescription')}
        action={
          <div className="flex flex-wrap gap-2">
            {access.accessScope === 'SYSTEM_ADMIN' ? (
              <Button
                nativeButton={false}
                variant="outline"
                render={<Link href={`/admin/companies/${companyId}`} />}
              >
                {t('manageOwnership')}
              </Button>
            ) : null}
            {access.permissions.canManageJobs ? (
              <Button
                nativeButton={false}
                render={<Link href={`/recruiter/companies/${companyId}/jobs/new`} />}
              >
                <Plus />
                {t('createJob')}
              </Button>
            ) : null}
          </div>
        }
      />
      <CompanyTabs companyId={companyId} />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('companyActionFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {editing && canEdit ? (
        <form onSubmit={(event) => void saveProfile(event)}>
          <Card>
            <CardHeader>
              <CardTitle>{t('editCompanyProfile')}</CardTitle>
              <CardDescription>{t('editCompanyProfileDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <CompanyProfileFields value={profile} onChange={setProfile} />
            </CardContent>
            <CardFooter className="justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setProfile(companyProfileFromDetail(company));
                  setEditing(false);
                }}
              >
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Spinner />
                    {t('saving')}
                  </>
                ) : (
                  t('saveProfile')
                )}
              </Button>
            </CardFooter>
          </Card>
        </form>
      ) : (
        <CompanyProfileCard
          company={company}
          membershipRole={access.membership?.role ?? null}
          accessScope={access.accessScope}
          canEdit={canEdit}
          onEdit={() => setEditing(true)}
        />
      )}
      <JobsTable
        companyId={companyId}
        jobs={jobs}
        canManageJobs={access.permissions.canManageJobs}
      />
    </div>
  );
}

function CompanyProfileCard({
  company,
  membershipRole,
  accessScope,
  canEdit,
  onEdit,
}: {
  company: CompanyDetail;
  membershipRole: string | null;
  accessScope: CompanyAccessDetail['accessScope'];
  canEdit: boolean;
  onEdit: () => void;
}) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const size =
    company.companySizeMin == null && company.companySizeMax == null
      ? t('notSpecified')
      : format.employeeRange(company.companySizeMin, company.companySizeMax);
  const websiteHref = sanitizeExternalUrl(company.websiteUrl);
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{t('companyProfile')}</CardTitle>
            {accessScope === 'SYSTEM_ADMIN' ? (
              <Badge variant="outline">{t('globalCompanyAccess')}</Badge>
            ) : membershipRole ? (
              <Badge variant="outline">{labels.membershipRole(membershipRole)}</Badge>
            ) : null}
          </div>
          <CardDescription>{company.description ?? t('noCompanyDescription')}</CardDescription>
        </div>
        {canEdit ? (
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil />
            {t('editProfile')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 md:grid-cols-3">
          <ProfileValue
            label={t('headquarters')}
            value={company.headquartersAddress ?? t('notSpecified')}
          />
          <ProfileValue label={t('companySize')} value={size} />
          <ProfileValue
            label={t('website')}
            value={
              websiteHref ? (
                <a
                  className="underline underline-offset-4"
                  href={websiteHref}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {company.websiteUrl}
                </a>
              ) : (
                t('notSpecified')
              )
            }
          />
        </div>
        <Separator />
        <div className="flex flex-col gap-2">
          <div className="text-xs font-medium text-muted-foreground">{t('industries')}</div>
          {company.industries.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {company.industries.map((industry) => (
                <Badge key={industry.id} variant="outline">
                  {industry.name}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('noIndustries')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ProfileValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="break-words text-sm font-medium">{value}</div>
    </div>
  );
}

const COMPANY_TABS = [
  { id: 'overview', labelKey: 'tabOverview', href: (id: string) => `/recruiter/companies/${id}` },
  { id: 'jobs', labelKey: 'tabJobs', href: (id: string) => `/recruiter/companies/${id}/jobs` },
  {
    id: 'analytics',
    labelKey: 'tabAnalytics',
    href: (id: string) => `/recruiter/companies/${id}/analytics`,
  },
  {
    id: 'interviews',
    labelKey: 'tabInterviews',
    href: (id: string) => `/recruiter/companies/${id}/interviews`,
  },
] as const;

/** Link tabs: the active tab comes from the current route. */
export function CompanyTabs({ companyId }: { companyId: string }) {
  const t = useTranslations('recruiter');
  const pathname = usePathname();
  const base = `/recruiter/companies/${companyId}`;
  const active =
    COMPANY_TABS.find((tab) => tab.id !== 'overview' && pathname.startsWith(`${base}/${tab.id}`))
      ?.id ?? 'overview';
  return (
    <Tabs value={active}>
      <TabsList className="max-w-full overflow-x-auto">
        {COMPANY_TABS.map((tab) => (
          <TabsTrigger
            key={tab.id}
            value={tab.id}
            nativeButton={false}
            render={<Link href={tab.href(companyId)} />}
          >
            {t(tab.labelKey)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function JobsTable({
  companyId,
  jobs,
  canManageJobs,
}: {
  companyId: string;
  jobs: ManagedJobListItem[];
  canManageJobs: boolean;
}) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const columns: AppDataGridColumn<ManagedJobListItem>[] = [
    {
      id: 'job',
      header: t('job'),
      size: 360,
      cell: ({ row }) => {
        const version = row.original.currentPublishedVersion ?? row.original.currentDraftVersion;
        return (
          <div className="flex flex-col gap-0.5 whitespace-normal py-1">
            <span className="font-medium">{version?.title ?? row.original.slug}</span>
            <span className="text-xs text-muted-foreground">{row.original.slug}</span>
          </div>
        );
      },
    },
    {
      id: 'status',
      header: t('status'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} label={labels.jobStatus(row.original.status)} />
      ),
    },
    {
      id: 'version',
      header: t('version'),
      size: 220,
      cell: ({ row }) => {
        const version = row.original.currentPublishedVersion ?? row.original.currentDraftVersion;
        return (
          <span className="text-sm tabular-nums">
            {version
              ? t('versionStatusAndNo', {
                  status: labels.jobVersionStatus(version.versionStatus),
                  version: format.number(version.versionNo),
                })
              : t('noVersion')}
          </span>
        );
      },
    },
    {
      id: 'action',
      header: () => <span className="sr-only">{t('action')}</span>,
      size: 100,
      cell: ({ row }) => (
        <Button
          nativeButton={false}
          size="sm"
          variant="ghost"
          render={<Link href={`/recruiter/companies/${companyId}/jobs/${row.original.id}`} />}
        >
          {t('manage')}
        </Button>
      ),
    },
  ];
  return (
    <Frame>
      <FramePanel className="p-0">
        <AppDataGrid
          columns={columns}
          data={jobs}
          getRowId={(row) => row.id}
          loading={false}
          minWidth={720}
          empty={
            <PageEmptyState
              title={t('noJobsTitle')}
              description={t('companyHubNoJobsDescription')}
              icon={<BriefcaseBusiness />}
            >
              {canManageJobs ? (
                <Button
                  nativeButton={false}
                  render={<Link href={`/recruiter/companies/${companyId}/jobs/new`} />}
                >
                  {t('createJob')}
                </Button>
              ) : null}
            </PageEmptyState>
          }
        />
      </FramePanel>
    </Frame>
  );
}
