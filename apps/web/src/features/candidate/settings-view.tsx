'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { AppWorkspace } from '@hiresense/types';
import { useTheme } from 'next-themes';
import {
  Bell,
  BriefcaseBusiness,
  FoldHorizontal,
  Globe,
  Moon,
  Palette,
  PanelTop,
  ShieldCheck,
  Sun,
  SunMoon,
  UnfoldHorizontal,
  UserRound,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { ChangePasswordForm } from '@/features/auth/change-password-form';
import { Button } from '@hiresense/ui/components/button';
import { StatusBadge } from '@/components/page/status-badge';
import { useContentLayout } from '@/components/content-layout-provider';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@hiresense/ui/components/toggle-group';
import { Spinner } from '@hiresense/ui/components/spinner';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { SettingsRail, useSettingsSection } from '@/components/page/settings-rail';
import { JobPersonalizationSettings } from '@/features/public/job-personalization-settings';
import {
  CompanyProfileFields,
  createEmptyCompanyProfile,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type { CompanyProfileValue } from '@/features/recruiter/types';
import { apiRequest, fetchMe, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';
import { NotificationSettings } from '@/features/notifications/notification-settings';
interface AccountSettings {
  id: string;
  email: string;
  emailVerified: boolean;
  roles: string[];
  workspaces: AppWorkspace[];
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

const SETTINGS_SECTIONS = [
  'account',
  'security',
  'appearance',
  'language',
  'layout',
  'notifications',
  'jobPreferences',
] as const;

export function SettingsView() {
  const router = useRouter();
  const t = useTranslations('settings');
  const common = useTranslations('common');
  const { layout, setLayout } = useContentLayout();
  const { theme, setTheme } = useTheme();
  const [section, setSection] = useSettingsSection(SETTINGS_SECTIONS);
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
        const session = await fetchMe();
        if (!active) return;
        if (!session) {
          router.replace('/login');
          return;
        }
        const value = await apiRequest<AccountSettings>('/api/account/me');
        if (!active) return;
        if (
          !Array.isArray(session.user.workspaces) ||
          value.workspaces.length !== session.user.workspaces.length ||
          value.workspaces.some((workspace) => !session.user.workspaces.includes(workspace))
        ) {
          const refreshed = await fetchMe({ force: true });
          if (!active) return;
          if (!refreshed) {
            router.replace('/login');
            return;
          }
        }
        if (active) setAccount(value);
      } catch (reason) {
        if (active) setError(getUserFacingError(reason, t('loadFailed')));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [router, t]);

  // Account or access changed elsewhere (recruiter decision, another tab): reload the snapshot
  // silently. The recruiter-request form draft and layout choice are separate state and stay.
  useRealtimeInvalidation({
    key: 'candidate-settings:account',
    topics: ['me'],
    resources: ['account', 'access'],
    mode: 'on-change',
    enabled: account !== null,
    refresh: async (signal) => {
      const value = await apiRequest<AccountSettings>('/api/account/me', { signal });
      if (signal.aborted) return;
      const session = await fetchMe();
      if (signal.aborted) return;
      if (
        !session ||
        !Array.isArray(session.user.workspaces) ||
        value.workspaces.length !== session.user.workspaces.length ||
        value.workspaces.some((workspace) => !session.user.workspaces.includes(workspace))
      ) {
        const refreshed = await fetchMe({ force: true });
        if (signal.aborted) return;
        if (!refreshed) {
          router.replace('/login');
          return;
        }
      }
      setAccount(value);
    },
  });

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
      setError(getUserFacingError(reason, t('requestFailed')));
    } finally {
      setRequesting(false);
    }
  }

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-96 max-w-full" />
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  if (!account)
    return <PageEmptyState title={t('unavailable')} description={error ?? t('loadFailed')} />;

  const recruiter = account.workspaces.includes('recruiter');
  const pendingRecruiter = account.recruiterRequest?.status === 'PENDING';
  const rejectedRecruiter = account.recruiterRequest?.status === 'REJECTED';

  const sections = [
    { id: 'account' as const, label: t('sectionAccount'), icon: UserRound },
    { id: 'security' as const, label: t('sectionSecurity'), icon: ShieldCheck },
    { id: 'appearance' as const, label: t('appearance'), icon: Palette },
    { id: 'language' as const, label: t('language'), icon: Globe },
    { id: 'layout' as const, label: t('contentLayout'), icon: PanelTop },
    { id: 'notifications' as const, label: t('sectionNotifications'), icon: Bell },
    { id: 'jobPreferences' as const, label: t('jobPreferences'), icon: BriefcaseBusiness },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader serif title={t('title')} description={t('description')} />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('saveFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <SettingsRail
        sections={sections}
        value={section}
        onValueChange={(next) => void setSection(next)}
      >
        {section === 'account' ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{t('account')}</CardTitle>
                <CardDescription>{t('accountDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-mono text-foreground">{account.email}</span>
                <StatusBadge
                  status={account.emailVerified ? 'ACTIVE' : 'PENDING'}
                  label={account.emailVerified ? t('emailVerified') : t('emailUnverified')}
                />
              </CardContent>
            </Card>
            <Card id="recruiter-access" className="scroll-mt-6">
              <CardHeader>
                <CardTitle>{t('recruiterAccess')}</CardTitle>
                <CardDescription>{t('recruiterDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                {recruiter ? (
                  <div className="flex flex-col gap-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">{t('recruiterActive')}</span>
                      <StatusBadge status="ACTIVE" label={t('recruiterBadge')} />
                    </div>
                    {account.recruiterRequest?.approvedCompany ? (
                      <Item variant="outline">
                        <ItemContent>
                          <ItemTitle>{account.recruiterRequest.approvedCompany.name}</ItemTitle>
                          <ItemDescription>{t('recruiterWorkspaceApproved')}</ItemDescription>
                        </ItemContent>
                      </Item>
                    ) : null}
                  </div>
                ) : pendingRecruiter ? (
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-muted-foreground">{t('requestPending')}</span>
                      <StatusBadge status="PENDING" label={t('pending')} />
                    </div>
                    {account.recruiterRequest?.company ? (
                      <Item variant="outline" className="flex-col items-stretch gap-2 text-sm">
                        <ItemTitle>{account.recruiterRequest.company.name}</ItemTitle>
                        <div className="text-muted-foreground">
                          {account.recruiterRequest.company.description}
                        </div>
                        <div>{account.recruiterRequest.company.websiteUrl}</div>
                        <div>{account.recruiterRequest.company.headquartersAddress}</div>
                        <div className="tabular-nums">
                          {account.recruiterRequest.company.companySizeMin}–
                          {account.recruiterRequest.company.companySizeMax} {t('employees')}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {account.recruiterRequest.company.industries.map((industry) => (
                            <Badge key={industry} variant="outline">
                              {industry}
                            </Badge>
                          ))}
                        </div>
                      </Item>
                    ) : null}
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => window.location.reload()}
                      >
                        {t('refreshStatus')}
                      </Button>
                    </div>
                  </div>
                ) : rejectedRecruiter && !showRecruiterForm ? (
                  <div className="flex flex-col gap-4">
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
                  <form className="flex flex-col gap-5" onSubmit={requestRecruiter}>
                    <CompanyProfileFields
                      value={companyProfile}
                      onChange={setCompanyProfile}
                      required
                    />
                    <div className="flex justify-end gap-2 border-t pt-4">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setShowRecruiterForm(false)}
                      >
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
          </>
        ) : null}
        {section === 'security' ? <ChangePasswordForm /> : null}
        {section === 'appearance' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('appearance')}</CardTitle>
              <CardDescription>{t('appearanceDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <ToggleGroup
                variant="outline"
                value={[theme ?? 'system']}
                onValueChange={(next) => {
                  if (next[0]) setTheme(next[0]);
                }}
                aria-label={t('appearance')}
              >
                <ToggleGroupItem value="light">
                  <Sun data-icon="inline-start" />
                  {t('themeLight')}
                </ToggleGroupItem>
                <ToggleGroupItem value="dark">
                  <Moon data-icon="inline-start" />
                  {t('themeDark')}
                </ToggleGroupItem>
                <ToggleGroupItem value="system">
                  <SunMoon data-icon="inline-start" />
                  {t('themeSystem')}
                </ToggleGroupItem>
              </ToggleGroup>
            </CardContent>
          </Card>
        ) : null}
        {section === 'language' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('language')}</CardTitle>
              <CardDescription>{t('languageDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <LocaleSwitcher />
            </CardContent>
          </Card>
        ) : null}
        {section === 'layout' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('contentLayout')}</CardTitle>
              <CardDescription>{t('contentLayoutDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <ToggleGroup
                variant="outline"
                value={[layout]}
                onValueChange={(next) => {
                  if (next[0] === 'fluid' || next[0] === 'contained') setLayout(next[0]);
                }}
                aria-label={t('contentLayout')}
              >
                <ToggleGroupItem value="fluid">
                  <UnfoldHorizontal data-icon="inline-start" />
                  {t('layoutFluid')}
                </ToggleGroupItem>
                <ToggleGroupItem value="contained">
                  <FoldHorizontal data-icon="inline-start" />
                  {t('layoutContained')}
                </ToggleGroupItem>
              </ToggleGroup>
              <p className="text-sm text-muted-foreground">
                {layout === 'fluid' ? t('layoutFluidDescription') : t('layoutContainedDescription')}
              </p>
            </CardContent>
          </Card>
        ) : null}
        {section === 'notifications' ? (
          <NotificationSettings workspaces={account.workspaces} />
        ) : null}
        {section === 'jobPreferences' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('jobPreferences')}</CardTitle>
              <CardDescription>{t('jobPreferencesDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <JobPersonalizationSettings onChanged={() => undefined} />
            </CardContent>
          </Card>
        ) : null}
      </SettingsRail>
    </div>
  );
}
