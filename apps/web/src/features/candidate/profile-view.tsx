'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SettingsRail, useSettingsSection } from '@/components/page/settings-rail';
import { CandidateProfileResumeSection } from '@/features/resume-profile/candidate-profile-resume-section';
import { Briefcase, GraduationCap, Link2, Sparkles, UserRound } from 'lucide-react';
import { LocationCascader } from '@/components/location/location-cascader';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@hiresense/ui/components/avatar';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { PhoneInput } from '@/components/reui/phone-input';
import type { CandidateProfile } from '@/features/candidate/types';
import {
  ApiError,
  apiRequest,
  apiUpload,
  fetchMe,
  getUserFacingError,
  hasWorkspaceAccess,
  useAuthSession,
  updateAuthUser,
} from '@/lib/api-client';

type ProfileForm = {
  fullName: string;
  phone: string;
  headline: string;
  summary: string;
  city: string;
  region: string;
  countryCode: string;
  experienceMonthsDeclared: string;
  portfolioUrl: string;
  githubUrl: string;
  linkedinUrl: string;
};

const emptyForm: ProfileForm = {
  fullName: '',
  phone: '',
  headline: '',
  summary: '',
  city: '',
  region: '',
  countryCode: '',
  experienceMonthsDeclared: '',
  portfolioUrl: '',
  githubUrl: '',
  linkedinUrl: '',
};
const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function toForm(profile: CandidateProfile): ProfileForm {
  return {
    fullName: profile.fullName,
    phone: profile.phone ?? '',
    headline: profile.headline ?? '',
    summary: profile.summary ?? '',
    city: profile.city ?? '',
    region: profile.region ?? '',
    countryCode: profile.countryCode ?? '',
    experienceMonthsDeclared:
      profile.experienceMonthsDeclared == null ? '' : String(profile.experienceMonthsDeclared),
    portfolioUrl: profile.portfolioUrl ?? '',
    githubUrl: profile.githubUrl ?? '',
    linkedinUrl: profile.linkedinUrl ?? '',
  };
}

const PROFILE_SECTIONS = ['basics', 'experience', 'education', 'skills', 'contact'] as const;

export function ProfileView() {
  const t = useTranslations('candidate');
  const router = useRouter();
  const tr = useTranslations('resumeProfile');
  const [section, setSection] = useSettingsSection(PROFILE_SECTIONS);
  const authSession = useAuthSession();
  const [profileState, setProfileState] = useState<'unknown' | 'existing' | 'missing'>('unknown');
  const [form, setForm] = useState<ProfileForm>(emptyForm);
  const [locationId, setLocationId] = useState('');
  const savedLocation = [form.city, form.region].filter(Boolean).join(', ');
  const [loading, setLoading] = useState(true);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!session || !hasWorkspaceAccess(session, 'candidate')) {
          router.replace('/login');
          return;
        }
        const profile = await apiRequest<CandidateProfile>('/api/candidates/me').catch(
          (loadError) => {
            if (loadError instanceof ApiError && loadError.status === 404) {
              if (!cancelled) setProfileState('missing');
              return null;
            }
            throw loadError;
          },
        );
        if (cancelled) return;
        if (!profile) return;
        setProfileState('existing');
        setForm(toForm(profile));
      } catch (loadError) {
        if (cancelled) return;
        setError(getUserFacingError(loadError, t('profileLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!AVATAR_TYPES.includes(file.type)) {
      setError(t('profileAvatarTypeError'));
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError(t('profileAvatarSizeError'));
      return;
    }
    setUploadingAvatar(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const result = await apiUpload<{ avatarUrl: string }>('/api/account/avatar', formData);
      updateAuthUser({ avatarUrl: result.avatarUrl });
    } catch (uploadError) {
      setError(getUserFacingError(uploadError, t('profileAvatarUploadError')));
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (profileState === 'unknown') return;
    setSaving(true);
    setError(null);
    const payload = {
      fullName: form.fullName.trim(),
      phone: form.phone.trim() || null,
      headline: form.headline.trim() || null,
      summary: form.summary.trim() || null,
      city: form.city.trim() || null,
      region: form.region.trim() || null,
      countryCode: form.countryCode.trim().toUpperCase() || null,
      experienceMonthsDeclared:
        form.experienceMonthsDeclared.trim() === '' ? null : Number(form.experienceMonthsDeclared),
      portfolioUrl: form.portfolioUrl.trim() || null,
      githubUrl: form.githubUrl.trim() || null,
      linkedinUrl: form.linkedinUrl.trim() || null,
    };
    try {
      const profile = await apiRequest<CandidateProfile>('/api/candidates/me', {
        method: profileState === 'existing' ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      setProfileState('existing');
      setForm(toForm(profile));
      setLocationId('');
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
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-[420px]" />
      </div>
    );

  const sections = [
    { id: 'basics' as const, label: t('profileSectionBasics'), icon: UserRound },
    { id: 'experience' as const, label: tr('experienceTitle'), icon: Briefcase },
    { id: 'education' as const, label: tr('educationTitle'), icon: GraduationCap },
    { id: 'skills' as const, label: tr('skillsTitle'), icon: Sparkles },
    { id: 'contact' as const, label: t('profileSectionContact'), icon: Link2 },
  ];

  const submitButton = (
    <Button type="submit" disabled={saving || profileState === 'unknown'}>
      {saving ? (
        <>
          <Spinner />
          {t('profileSaving')}
        </>
      ) : profileState === 'unknown' ? (
        t('profileUnavailable')
      ) : profileState === 'existing' ? (
        t('profileSaveChanges')
      ) : (
        t('profileCreate')
      )}
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif
        title={t('profileTitle')}
        description={
          profileState === 'unknown'
            ? t('profileUnavailable')
            : profileState === 'existing'
              ? t('profileDescExisting')
              : t('profileDescNew')
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('profileAlertTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <SettingsRail
        sections={sections}
        value={section}
        onValueChange={(next) => void setSection(next)}
      >
        {section === 'basics' ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{t('profileAvatarTitle')}</CardTitle>
                <CardDescription>{t('profileAvatarDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
                <Avatar size="lg" className="size-20">
                  {authSession?.user.avatarUrl ? (
                    <AvatarImage src={authSession.user.avatarUrl} alt={t('profileAvatarAlt')} />
                  ) : null}
                  <AvatarFallback className="text-lg">
                    {(form.fullName || authSession?.user.email || 'U').slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <Field>
                  <FieldLabel htmlFor="avatar">{t('profileAvatarTitle')}</FieldLabel>
                  <Input
                    id="avatar"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingAvatar}
                    onChange={uploadAvatar}
                  />
                  <FieldDescription>{t('profileAvatarHint')}</FieldDescription>
                  {uploadingAvatar ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Spinner />
                      {t('profileUploadingAvatar')}
                    </div>
                  ) : null}
                </Field>
              </CardContent>
            </Card>
            <form onSubmit={(event) => void save(event)}>
              <Card>
                <CardHeader>
                  <CardTitle>{t('profileInfoTitle')}</CardTitle>
                  <CardDescription>{t('profileInfoDescription')}</CardDescription>
                </CardHeader>
                <CardContent>
                  <FieldGroup>
                    <div className="grid gap-4 md:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="fullName">{t('profileFullName')}</FieldLabel>
                        <Input
                          id="fullName"
                          required
                          value={form.fullName}
                          onChange={(event) =>
                            setForm((current) => ({ ...current, fullName: event.target.value }))
                          }
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="phone">{t('profilePhone')}</FieldLabel>
                        <PhoneInput
                          id="phone"
                          value={form.phone}
                          onChange={(phone) =>
                            setForm((current) => ({ ...current, phone: phone ?? '' }))
                          }
                        />
                      </Field>
                    </div>
                    <Field>
                      <FieldLabel htmlFor="headline">{t('profileHeadline')}</FieldLabel>
                      <Input
                        id="headline"
                        placeholder={t('profileHeadlinePlaceholder')}
                        value={form.headline}
                        onChange={(event) =>
                          setForm((current) => ({ ...current, headline: event.target.value }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="summary">{t('profileSummary')}</FieldLabel>
                      <Textarea
                        id="summary"
                        rows={6}
                        placeholder={t('profileSummaryPlaceholder')}
                        value={form.summary}
                        onChange={(event) =>
                          setForm((current) => ({ ...current, summary: event.target.value }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="profile-location">{t('profileLocation')}</FieldLabel>
                      <LocationCascader
                        id="profile-location"
                        value={locationId}
                        ariaLabel={t('profileLocation')}
                        placeholder={savedLocation || undefined}
                        onChange={(selection) => {
                          setLocationId(selection.id);
                          setForm((current) => ({
                            ...current,
                            region: selection.path[0] ?? '',
                            city: selection.path[1] ?? '',
                            countryCode: selection.id ? (selection.countryCode ?? '') : '',
                          }));
                        }}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="experienceMonthsDeclared">
                        {t('profileExperienceLabel')}
                      </FieldLabel>
                      <Input
                        id="experienceMonthsDeclared"
                        type="number"
                        min={0}
                        value={form.experienceMonthsDeclared}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            experienceMonthsDeclared: event.target.value,
                          }))
                        }
                        className="max-w-48"
                      />
                    </Field>
                  </FieldGroup>
                </CardContent>
                <CardFooter className="justify-end border-t">{submitButton}</CardFooter>
              </Card>
            </form>
          </>
        ) : null}
        {section === 'experience' ? (
          <CandidateProfileResumeSection section="experience" title={tr('experienceTitle')} />
        ) : null}
        {section === 'education' ? (
          <CandidateProfileResumeSection section="education" title={tr('educationTitle')} />
        ) : null}
        {section === 'skills' ? (
          <CandidateProfileResumeSection section="skills" title={tr('skillsTitle')} />
        ) : null}
        {section === 'contact' ? (
          <form onSubmit={(event) => void save(event)}>
            <Card>
              <CardHeader>
                <CardTitle>{t('profileLinksTitle')}</CardTitle>
                <CardDescription>{t('profileLinksDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="portfolioUrl">{t('profilePortfolioLabel')}</FieldLabel>
                    <Input
                      id="portfolioUrl"
                      type="url"
                      placeholder={t('profilePortfolioPlaceholder')}
                      value={form.portfolioUrl}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, portfolioUrl: event.target.value }))
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="githubUrl">{t('profileGithubLabel')}</FieldLabel>
                    <Input
                      id="githubUrl"
                      type="url"
                      placeholder={t('profileGithubPlaceholder')}
                      value={form.githubUrl}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, githubUrl: event.target.value }))
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="linkedinUrl">{t('profileLinkedinLabel')}</FieldLabel>
                    <Input
                      id="linkedinUrl"
                      type="url"
                      placeholder={t('profileLinkedinPlaceholder')}
                      value={form.linkedinUrl}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, linkedinUrl: event.target.value }))
                      }
                    />
                  </Field>
                </FieldGroup>
              </CardContent>
              <CardFooter className="justify-end border-t">{submitButton}</CardFooter>
            </Card>
          </form>
        ) : null}
      </SettingsRail>
    </div>
  );
}
