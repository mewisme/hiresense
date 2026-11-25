'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { JobForm, createEmptyJobForm, toJobPayload } from '@/features/recruiter/job-form';
import type { JobFormValue, SkillOption } from '@/features/recruiter/types';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

export function JobCreateView({ companyId }: { companyId: string }) {
  const t = useTranslations('recruiter');
  const router = useRouter();
  const [skills, setSkills] = useState<SkillOption[]>([]);
  const [form, setForm] = useState<JobFormValue>(() => createEmptyJobForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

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
        const next = await apiRequest<SkillOption[]>('/api/skills');
        if (!cancelled) setSkills(next);
      } catch (loadError) {
        if (!cancelled) setSkillsError(getUserFacingError(loadError, t('skillsLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router, attempt]);

  async function create() {
    setSaving(true);
    setError(null);
    try {
      const result = await apiRequest<{ id: string }>(`/api/companies/${companyId}/jobs`, {
        method: 'POST',
        body: JSON.stringify(toJobPayload(form)),
      });
      toast.add({
        type: 'success',
        title: t('draftCreatedTitle'),
        description: t('draftCreatedDescription'),
      });
      router.push(`/recruiter/companies/${companyId}/jobs/${result.id}`);
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('jobCreateError')));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-[560px]" />
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader title={t('createJobTitle')} description={t('createJobDescription')} />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('jobCreateErrorTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {skillsError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('skillsLoadErrorTitle')}</AlertTitle>
          <AlertDescription>{skillsError}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSkillsError(null);
                setLoading(true);
                setAttempt((current) => current + 1);
              }}
            >
              {t('retry')}
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      <JobForm
        value={form}
        onChange={setForm}
        skills={skills}
        saving={saving}
        submitLabel={t('createDraftJob')}
        stepped
        onSubmit={() => void create()}
      />
    </div>
  );
}
