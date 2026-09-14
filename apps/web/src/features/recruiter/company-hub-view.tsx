'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BriefcaseBusiness, Pencil, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { Separator } from '@hiresense/ui/components/separator';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { toast } from '@hiresense/ui/components/toast';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import {
  CompanyProfileFields,
  companyProfileFromDetail,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type {
  CompanyDetail,
  CompanyMemberDetail,
  CompanyProfileValue,
  ManagedJobListItem,
} from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

const EDIT_ROLES = new Set(['OWNER', 'ADMIN', 'RECRUITER']);

export function CompanyHubView({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [company, setCompany] = useState<CompanyDetail | null>(null);
  const [membershipRole, setMembershipRole] = useState<string | null>(null);
  const [profile, setProfile] = useState<CompanyProfileValue | null>(null);
  const [jobs, setJobs] = useState<ManagedJobListItem[]>([]);
  const [editing, setEditing] = useState(false);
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
        const [companyResult, nextJobs] = await Promise.all([
          apiRequest<CompanyMemberDetail>(`/api/companies/${companyId}`),
          apiRequest<ManagedJobListItem[]>(`/api/companies/${companyId}/jobs`),
        ]);
        if (cancelled) return;
        setCompany(companyResult.company);
        setMembershipRole(companyResult.membership.role);
        setProfile(companyProfileFromDetail(companyResult.company));
        setJobs(nextJobs);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load company.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [companyId, router]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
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
        title: 'Company updated',
        description: 'Company profile and industries were saved.',
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to update company.');
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    );

  if (!company || !profile)
    return (
      <PageEmptyState
        title="Unable to load company"
        description={error ?? 'The company is unavailable.'}
      />
    );

  const canEdit = membershipRole != null && EDIT_ROLES.has(membershipRole);

  return (
    <div className="space-y-6">
      <PageHeader
        title={company.name}
        description="Manage company context, job drafts, published openings, and applicant review."
        action={
          <Button
            nativeButton={false}
            render={<Link href={`/recruiter/companies/${companyId}/jobs/new`} />}
          >
            <Plus />
            Create job
          </Button>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Company action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {editing && canEdit ? (
        <form onSubmit={(event) => void saveProfile(event)}>
          <Card>
            <CardHeader>
              <CardTitle>Edit company profile</CardTitle>
              <CardDescription>
                Company context is shared across job discovery, recommendations, and recruiter
                workflows.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CompanyProfileFields value={profile} onChange={setProfile} />
            </CardContent>
            <CardFooter className="justify-end gap-2 border-t">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setProfile(companyProfileFromDetail(company));
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Spinner />
                    Saving
                  </>
                ) : (
                  'Save profile'
                )}
              </Button>
            </CardFooter>
          </Card>
        </form>
      ) : (
        <CompanyProfileCard
          company={company}
          membershipRole={membershipRole}
          canEdit={canEdit}
          onEdit={() => setEditing(true)}
        />
      )}
      {jobs.length === 0 ? (
        <Empty className="min-h-64 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BriefcaseBusiness />
            </EmptyMedia>
            <EmptyTitle>No jobs yet</EmptyTitle>
            <EmptyDescription>
              Create a structured job draft and publish it to start receiving applications.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              nativeButton={false}
              render={<Link href={`/recruiter/companies/${companyId}/jobs/new`} />}
            >
              Create job
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <JobsTable companyId={companyId} jobs={jobs} />
      )}
    </div>
  );
}

function CompanyProfileCard({
  company,
  membershipRole,
  canEdit,
  onEdit,
}: {
  company: CompanyDetail;
  membershipRole: string | null;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const size = formatCompanySize(company.companySizeMin, company.companySizeMax);
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Company profile</CardTitle>
            {membershipRole ? <Badge variant="outline">{membershipRole}</Badge> : null}
          </div>
          <CardDescription>{company.description ?? 'No company description yet.'}</CardDescription>
        </div>
        {canEdit ? (
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil />
            Edit profile
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 md:grid-cols-3">
          <ProfileValue
            label="Headquarters"
            value={company.headquartersAddress ?? 'Not specified'}
          />
          <ProfileValue label="Company size" value={size} />
          <ProfileValue
            label="Website"
            value={
              company.websiteUrl ? (
                <a
                  className="underline underline-offset-4"
                  href={company.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {company.websiteUrl}
                </a>
              ) : (
                'Not specified'
              )
            }
          />
        </div>
        <Separator />
        <div>
          <div className="mb-2 text-xs font-medium text-muted-foreground">Industries</div>
          {company.industries.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {company.industries.map((industry) => (
                <Badge key={industry.id} variant="secondary">
                  {industry.name}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No industries specified.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ProfileValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 break-words text-sm font-medium">{value}</div>
    </div>
  );
}

function formatCompanySize(min: number | null, max: number | null) {
  if (min != null && max != null)
    return `${min.toLocaleString()}–${max.toLocaleString()} employees`;
  if (min != null) return `${min.toLocaleString()}+ employees`;
  if (max != null) return `Up to ${max.toLocaleString()} employees`;
  return 'Not specified';
}

function JobsTable({ companyId, jobs }: { companyId: string; jobs: ManagedJobListItem[] }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Job</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Version</TableHead>
            <TableHead className="text-right">Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((job) => {
            const version = job.currentPublishedVersion ?? job.currentDraftVersion;
            return (
              <TableRow key={job.id}>
                <TableCell>
                  <div className="font-medium">{version?.title ?? job.slug}</div>
                  <div className="text-xs text-muted-foreground">{job.slug}</div>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{job.status}</Badge>
                </TableCell>
                <TableCell>
                  {version ? `${version.versionStatus} v${version.versionNo}` : 'No version'}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    nativeButton={false}
                    size="sm"
                    variant="ghost"
                    render={<Link href={`/recruiter/companies/${companyId}/jobs/${job.id}`} />}
                  >
                    Manage
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
