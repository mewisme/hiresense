'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  NotificationItem,
  NotificationsResponse,
  NotificationWorkspace,
} from '@hiresense/types';
import { Button } from '@hiresense/ui/components/button';
import { PagePagination } from '@/components/reui/page-pagination';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { Badge } from '@/components/reui/badge';
import { CategoryFilter } from '@/components/reui/category-filter';
import { Frame, FrameFooter, FrameHeader, FramePanel } from '@/components/reui/frame';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { useNotifications } from './notifications-provider';
import { notificationEventKey } from './notification-event-keys';

export function NotificationsView({ workspace }: { workspace: NotificationWorkspace }) {
  const t = useTranslations('notifications');
  const format = useAppFormatters();
  const router = useRouter();
  const tApp = useTranslations('appShell');
  const tCommon = useTranslations('common');
  const { markRead, markAllRead } = useNotifications();
  const [actionError, setActionError] = useState<string | null>(null);

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [readStatus, setReadStatus] = useState<'ALL' | 'UNREAD' | 'READ'>('ALL');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: '20',
          workspace,
          readStatus,
        });
        const result = await apiRequest<NotificationsResponse>(`/api/notifications?${params}`);
        if (cancelled) return;
        setItems(result.items);
        setTotalPages(result.pagination.totalPages);
        setTotal(result.pagination.total);
      } catch (loadError) {
        if (!cancelled) {
          setError(getUserFacingError(loadError, t('loadFailed')));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, readStatus, refreshKey, workspace]);

  async function handleClick(item: NotificationItem) {
    setActionError(null);
    try {
      const { targetPath } = await markRead(item.id);
      const readAt = new Date().toISOString();
      setItems((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, readAt: entry.readAt ?? readAt } : entry,
        ),
      );
      if (targetPath) {
        router.push(targetPath);
      }
    } catch (clickError) {
      setActionError(getUserFacingError(clickError, t('markReadFailed')));
    }
  }

  async function handleMarkAll() {
    setActionError(null);
    try {
      await markAllRead(workspace);
      setRefreshKey((v) => v + 1);
    } catch (markError) {
      setActionError(getUserFacingError(markError, t('markAllReadFailed')));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        serif={workspace === 'candidate'}
        title={t('title')}
        description={t('description')}
        action={
          <>
            <Button variant="outline" onClick={handleMarkAll}>
              <CheckCheck data-icon="inline-start" />
              {t('markAllRead')}
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href="/candidate/settings?section=notifications" />}
            >
              <Settings data-icon="inline-start" />
              {t('preferences')}
            </Button>
          </>
        }
      />

      {actionError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      <Frame>
        <FrameHeader>
          <CategoryFilter
            size="sm"
            ariaLabel={t('title')}
            value={readStatus}
            onChange={(value) => {
              setReadStatus(value as 'ALL' | 'UNREAD' | 'READ');
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: t('all') },
              { value: 'UNREAD', label: t('unread') },
              { value: 'READ', label: t('read') },
            ]}
          />
        </FrameHeader>
        <FramePanel className="p-0">
          {loading ? (
            <ItemGroup>
              {[0, 1, 2, 3].map((index) => (
                <Item key={index}>
                  <ItemContent>
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          ) : error ? (
            <div className="p-4">
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  <span>{error}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRefreshKey((value) => value + 1)}
                  >
                    {tCommon('retry')}
                  </Button>
                </AlertDescription>
              </Alert>
            </div>
          ) : items.length === 0 ? (
            <PageEmptyState
              title={t('emptyTitle')}
              description={t('emptyDescription')}
              icon={<Bell />}
            />
          ) : (
            <ItemGroup>
              {items.map((item, index) => (
                <div key={item.id}>
                  {index > 0 ? <ItemSeparator /> : null}
                  <Item
                    render={<button type="button" onClick={() => handleClick(item)} />}
                    className="w-full text-left transition-colors hover:bg-muted/50"
                  >
                    <ItemContent className="min-w-0">
                      <ItemTitle>
                        {!item.readAt ? (
                          <span
                            className="size-2 shrink-0 rounded-full bg-brand"
                            aria-hidden="true"
                          />
                        ) : null}
                        {t(notificationEventKey(item))}
                        <Badge variant="outline">{tApp(item.workspace)}</Badge>
                      </ItemTitle>
                      {item.company || item.job ? (
                        <ItemDescription>
                          {[item.company?.name, item.job?.title].filter(Boolean).join(' · ')}
                        </ItemDescription>
                      ) : null}
                    </ItemContent>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {format.date(item.createdAt)}
                    </span>
                  </Item>
                </div>
              ))}
            </ItemGroup>
          )}
        </FramePanel>
        {!loading && totalPages > 1 ? (
          <FrameFooter className="flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="tabular-nums">
              {page} / {totalPages} ({total})
            </span>
            <PagePagination
              className="mx-0 w-auto justify-end"
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          </FrameFooter>
        ) : null}
      </Frame>
    </div>
  );
}
