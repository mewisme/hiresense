'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import { JobForm, createEmptyJobForm, toJobPayload } from '@/features/recruiter/job-form';
import type { JobFormValue, SkillOption } from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

export function JobCreateView({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [skills, setSkills] = useState<SkillOption[]>([]);
  const [form, setForm] = useState<JobFormValue>(() => createEmptyJobForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const next = await apiRequest<SkillOption[]>('/api/skills');
        if (!cancelled) setSkills(next);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load skills.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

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
        title: 'Draft created',
        description: 'Review the draft and run Job Intelligence before publishing if useful.',
      });
      router.push(`/recruiter/companies/${companyId}/jobs/${result.id}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to create job.');
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-[560px]" />
      </div>
    );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader
        title="Create job"
        description="Create a structured draft. AI analysis remains optional and recruiter-controlled after the draft is saved."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to create job</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <JobForm
        value={form}
        onChange={setForm}
        skills={skills}
        saving={saving}
        submitLabel="Create draft job"
        onSubmit={() => void create()}
      />
    </div>
  );
}
