'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Bookmark, BriefcaseBusiness, MapPin } from 'lucide-react';
import { CategoryFilter } from '@/components/reui/category-filter';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@hiresense/ui/components/input-group';
import { Button } from '@hiresense/ui/components/button';
import {
  Item,
  ItemContent,
  ItemSeparator,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import type { SavedJobListItem } from '@/features/candidate/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { CompanyLogo } from '@/features/public/company-logo';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';

export function SavedJobsView() {
  const t = useTranslations('candidate');
  const tc = useTranslations('common');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [items, setItems] = useState<SavedJobListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState('ALL');
  const [query, setQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!session || !hasWorkspaceAccess(session, 'candidate')) {
          router.replace('/login');
          return;
        }
        const result = await apiRequest<SavedJobListItem[]>('/api/candidates/me/saved-jobs');
        if (!cancelled) setItems(result);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('savedLoadError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router, reloadKey]);

  const visible = items.filter((item) => {
    if (category === 'REMOTE' && item.version.workplaceType !== 'REMOTE') return false;
    if (category === 'FULL_TIME' && item.version.employmentType !== 'FULL_TIME') return false;
    if (category === 'CONTRACT' && item.version.employmentType !== 'CONTRACT') return false;
    if (query && !item.company.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif
        title={t('savedTitle')}
        description={t('savedDescription')}
        action={
          <Button nativeButton={false} render={<Link href="/jobs" />}>
            <BriefcaseBusiness />
            {t('browseJobs')}
          </Button>
        }
      />
      <Frame>
        {!loading && !error && items.length > 0 ? (
          <FrameHeader className="gap-2 sm:flex-row sm:items-center">
            <CategoryFilter
              options={[
                { value: 'ALL', label: t('savedFilterAll') },
                { value: 'REMOTE', label: labels.workplaceType('REMOTE') },
                { value: 'FULL_TIME', label: labels.employmentType('FULL_TIME') },
                { value: 'CONTRACT', label: labels.employmentType('CONTRACT') },
              ]}
              value={category}
              onChange={setCategory}
              ariaLabel={t('savedTitle')}
              size="sm"
            />
            <InputGroup className="sm:w-72">
              <InputGroupAddon align="inline-start">
                <BriefcaseBusiness />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('savedTitle')}
                aria-label={t('savedTitle')}
              />
            </InputGroup>
          </FrameHeader>
        ) : null}
        <FramePanel className="p-0">
          {error ? (
            <div className="p-4">
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  <span>{error}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReloadKey((key) => key + 1)}
                  >
                    {tc('retry')}
                  </Button>
                </AlertDescription>
              </Alert>
            </div>
          ) : null}
          {loading ? (
            <ItemGroup>
              {[0, 1, 2].map((index) => (
                <Item key={index}>
                  <Skeleton className="size-10 shrink-0" />
                  <ItemContent>
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-4 w-2/3" />
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          ) : null}
          {!loading && !error && items.length === 0 ? (
            <PageEmptyState
              title={t('savedEmptyTitle')}
              description={t('savedEmptyDescription')}
              icon={<Bookmark />}
            >
              <Button nativeButton={false} render={<Link href="/jobs" />}>
                {t('browseJobs')}
              </Button>
            </PageEmptyState>
          ) : null}
          {!loading && !error && items.length > 0 ? (
            <ItemGroup>
              {visible.map((item, index) => (
                <div key={item.id}>
                  {index > 0 ? <ItemSeparator /> : null}
                  <Item
                    render={<Link href={`/jobs/${item.id}`} />}
                    className="items-start transition-colors hover:bg-muted/50"
                  >
                    <CompanyLogo
                      logoUrl={item.company.logoUrl}
                      name={item.company.name}
                      className="size-10 shrink-0"
                    />
                    <ItemContent className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{item.company.name}</span>
                        <span>{t('savedAt', { date: format.date(item.savedAt) })}</span>
                      </div>
                      <ItemTitle>{item.version.title}</ItemTitle>
                      <ItemDescription className="line-clamp-2">
                        {item.version.summary ?? item.version.description}
                      </ItemDescription>
                      <div className="flex flex-wrap gap-1">
                        {item.version.locations.slice(0, 2).map((location) => (
                          <Badge key={location.displayName} variant="outline">
                            <MapPin />
                            {location.displayName}
                          </Badge>
                        ))}
                        {item.version.employmentType ? (
                          <Badge variant="outline">
                            {labels.employmentType(item.version.employmentType)}
                          </Badge>
                        ) : null}
                        {item.version.skills.slice(0, 3).map((skill) => (
                          <Badge key={skill.skillId} variant="outline">
                            {skill.name}
                          </Badge>
                        ))}
                      </div>
                    </ItemContent>
                  </Item>
                </div>
              ))}
            </ItemGroup>
          ) : null}
        </FramePanel>
      </Frame>
    </div>
  );
}
