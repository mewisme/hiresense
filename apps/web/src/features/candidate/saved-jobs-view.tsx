'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Bookmark, BriefcaseBusiness, CircleAlert, MapPin } from 'lucide-react';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageHeader } from '@/components/page/page-header';
import type { SavedJobListItem } from '@/features/candidate/types';
import { apiRequest, getAuthSession, hasRole } from '@/lib/api-client';

export function SavedJobsView() {
  const router = useRouter();
  const [items, setItems] = useState<SavedJobListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || !hasRole(session, 'CANDIDATE')) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    apiRequest<SavedJobListItem[]>('/api/candidates/me/saved-jobs')
      .then((result) => {
        if (!cancelled) setItems(result);
      })
      .catch((loadError) => {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load saved jobs.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Saved jobs"
        description="Keep a shortlist while browsing, then return when you are ready to compare or apply."
        action={
          <Button nativeButton={false} render={<Link href="/jobs" />}>
            <BriefcaseBusiness />
            Browse jobs
          </Button>
        }
      />
      {error ? (
        <Empty className="min-h-72 border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleAlert />
            </EmptyMedia>
            <EmptyTitle>Unable to load saved jobs</EmptyTitle>
            <EmptyDescription>{error}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <Empty className="min-h-72 border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Bookmark />
            </EmptyMedia>
            <EmptyTitle>No saved jobs yet</EmptyTitle>
            <EmptyDescription>
              Save roles from public job pages to build a shortlist here.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button nativeButton={false} render={<Link href="/jobs" />}>
              Browse jobs
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <ItemGroup className="gap-2">
          {items.map((item) => (
            <Item
              key={item.id}
              variant="outline"
              render={<Link href={`/jobs/${item.id}`} />}
              className="items-start bg-card p-4 transition-colors hover:bg-muted/40 sm:p-5"
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                <BriefcaseBusiness className="size-4" />
              </div>
              <ItemContent className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{item.company.name}</span>
                  <span>
                    Saved{' '}
                    {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                      new Date(item.savedAt),
                    )}
                  </span>
                </div>
                <ItemTitle className="mt-1 text-base">{item.version.title}</ItemTitle>
                <ItemDescription className="mt-1 line-clamp-2">
                  {item.version.summary ?? item.version.description}
                </ItemDescription>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {item.version.locations.slice(0, 2).map((location) => (
                    <Badge key={location.displayName} variant="outline">
                      <MapPin className="size-3" />
                      {location.displayName}
                    </Badge>
                  ))}
                  {item.version.employmentType ? (
                    <Badge variant="outline">
                      {item.version.employmentType.replaceAll('_', ' ')}
                    </Badge>
                  ) : null}
                  {item.version.skills.slice(0, 3).map((skill) => (
                    <Badge key={skill.skillId} variant="secondary">
                      {skill.name}
                    </Badge>
                  ))}
                </div>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      ) : null}
    </div>
  );
}
