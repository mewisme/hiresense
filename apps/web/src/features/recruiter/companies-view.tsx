'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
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
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { PageHeader } from '@/components/page/page-header';
import {
  CompanyProfileFields,
  createEmptyCompanyProfile,
  toCompanyProfilePayload,
} from '@/features/recruiter/company-profile-fields';
import type {
  CompanyDetail,
  CompanyMembershipItem,
  CompanyProfileValue,
} from '@/features/recruiter/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

export function CompaniesView() {
  const router = useRouter();
  const [items, setItems] = useState<CompanyMembershipItem[]>([]);
  const [profile, setProfile] = useState<CompanyProfileValue>(createEmptyCompanyProfile);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    setItems(await apiRequest<CompanyMembershipItem[]>('/api/companies/me'));
  }

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'RECRUITER')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        await reload();
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load companies.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function createCompany(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const company = await apiRequest<CompanyDetail>('/api/companies', {
        method: 'POST',
        body: JSON.stringify(toCompanyProfilePayload(profile)),
      });
      setProfile(createEmptyCompanyProfile());
      await reload();
      toast.add({
        type: 'success',
        title: 'Company created',
        description: 'The company workspace is ready.',
      });
      router.push(`/recruiter/companies/${company.id}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to create company.');
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-80 max-w-full" />
        <div className="grid gap-6 xl:grid-cols-[minmax(420px,0.9fr)_1.1fr]">
          <Skeleton className="h-[720px]" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Companies"
        description="Create a company workspace or open one where you have an active membership."
      />
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Company action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(420px,0.9fr)_1.1fr]">
        <form onSubmit={(event) => void createCompany(event)}>
          <Card>
            <CardHeader>
              <CardTitle>Create company</CardTitle>
              <CardDescription>
                Add enough company context for realistic job discovery and matching across any
                industry.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CompanyProfileFields value={profile} onChange={setProfile} />
            </CardContent>
            <CardFooter className="justify-end border-t">
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Spinner />
                    Creating
                  </>
                ) : (
                  'Create company'
                )}
              </Button>
            </CardFooter>
          </Card>
        </form>
        {items.length === 0 ? (
          <Empty className="min-h-64 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 />
              </EmptyMedia>
              <EmptyTitle>No companies yet</EmptyTitle>
              <EmptyDescription>
                Create your first company workspace to begin publishing jobs.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-2">
            {items.map((item) => (
              <Item
                key={item.id}
                variant="outline"
                render={<Link href={`/recruiter/companies/${item.company.id}`} />}
                className="p-4"
              >
                <ItemContent>
                  <ItemTitle className="text-base">{item.company.name}</ItemTitle>
                  <ItemDescription>{item.company.description ?? item.company.slug}</ItemDescription>
                  {item.company.industries.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.company.industries.slice(0, 4).map((industry) => (
                        <Badge key={industry.id} variant="secondary">
                          {industry.name}
                        </Badge>
                      ))}
                      {item.company.industries.length > 4 ? (
                        <Badge variant="outline">+{item.company.industries.length - 4}</Badge>
                      ) : null}
                    </div>
                  ) : null}
                </ItemContent>
                <ItemActions>
                  <Badge variant="outline">{item.role}</Badge>
                  <Badge variant="secondary">{item.status}</Badge>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </div>
    </div>
  );
}
