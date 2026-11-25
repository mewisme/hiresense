'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { NotificationWorkspace } from '@hiresense/types';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@hiresense/ui/components/popover';
import { toast } from '@hiresense/ui/components/toast';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { getUserFacingError } from '@/lib/api-client';
import { notificationEventKey } from './notification-event-keys';
import { useNotifications } from './notifications-provider';

export function NotificationBell({ workspace }: { workspace: NotificationWorkspace }) {
  const t = useTranslations('notifications');
  const format = useAppFormatters();
  const router = useRouter();
  const { unreadTotal, latestItems, markRead, markAllRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  async function handleItemClick(item: (typeof latestItems)[number]) {
    setOpen(false);
    try {
      const { targetPath } = await markRead(item.id);
      if (targetPath) {
        router.push(targetPath);
      }
    } catch (error) {
      toast.add({ type: 'error', title: getUserFacingError(error, t('markReadFailed')) });
    }
  }

  async function handleMarkAll() {
    setMarkingAll(true);
    try {
      await markAllRead(workspace);
    } catch (error) {
      toast.add({ type: 'error', title: getUserFacingError(error, t('markAllReadFailed')) });
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative text-muted-foreground hover:text-foreground"
            aria-label={t('title')}
          />
        }
      >
        <Bell className="size-4" />
        {unreadTotal > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground font-mono">
            {unreadTotal > 9 ? '9+' : unreadTotal}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold">{t('title')}</h4>
            {unreadTotal > 0 ? <Badge variant="outline">{unreadTotal}</Badge> : null}
          </div>
          {unreadTotal > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto p-1 text-xs text-muted-foreground hover:text-foreground"
              disabled={markingAll}
              onClick={handleMarkAll}
            >
              <CheckCheck className="size-3.5 mr-1" />
              {t('markAllRead')}
            </Button>
          ) : null}
        </div>

        <div className="max-h-80 divide-y divide-border overflow-y-auto">
          {latestItems.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{t('emptyTitle')}</div>
          ) : (
            latestItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="flex w-full flex-col gap-1 p-3.5 text-left text-xs transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:bg-muted/50"
                onClick={() => handleItemClick(item)}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {!item.readAt ? (
                      <span className="size-2 rounded-full bg-brand shrink-0" />
                    ) : null}
                    <span className="font-semibold text-foreground">
                      {t(notificationEventKey(item))}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0 font-mono">
                    {format.date(item.createdAt)}
                  </span>
                </div>
                {item.company || item.job ? (
                  <div className="text-muted-foreground flex flex-wrap gap-1 items-center">
                    {item.company ? <span>{item.company.name}</span> : null}
                    {item.company && item.job ? <span>·</span> : null}
                    {item.job ? <span>{item.job.title}</span> : null}
                  </div>
                ) : null}
              </button>
            ))
          )}
        </div>

        <div className="border-t border-border p-2 text-center">
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-xs"
            nativeButton={false}
            render={<Link href={`/${workspace}/notifications`} onClick={() => setOpen(false)} />}
          >
            {t('all')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
