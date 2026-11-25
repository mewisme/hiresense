'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { enUS, vi } from 'date-fns/locale';
import type { InterviewCalendarItem } from '@hiresense/types';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { PageHeader } from '@/components/page/page-header';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { EventCalendar } from '@/components/reui/event-calendar/event-calendar';
import { EventCalendarContent } from '@/components/reui/event-calendar/event-calendar-content';
import { EventCalendarNav } from '@/components/reui/event-calendar/event-calendar-nav';
import { Frame, FramePanel } from '@/components/reui/frame';
import { useIsMobile } from '@/hooks/use-mobile';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

type Audience = 'recruiter' | 'candidate';
type Range = { from: Date; to: Date };
type LoadState =
  | { status: 'loading'; key: string }
  | { status: 'error'; key: string; message: string }
  | { status: 'ready'; key: string; items: InterviewCalendarItem[] };

export function InterviewCalendarView({
  audience,
  companyId,
}: {
  audience: Audience;
  companyId?: string;
}) {
  const t = useTranslations('interviews');
  const locale = useLocale();
  const router = useRouter();
  const isMobile = useIsMobile();
  const [range, setRange] = useState<Range | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading', key: '' });
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const requestKey = range
    ? `${range.from.toISOString()}|${range.to.toISOString()}|${attempt}`
    : '';

  useEffect(() => {
    if (!range) return;
    let active = true;
    const key = requestKey;
    const basePath =
      audience === 'recruiter'
        ? `/api/companies/${encodeURIComponent(companyId ?? '')}/interviews`
        : '/api/candidates/me/interviews';
    const query = new URLSearchParams({
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    });
    async function load() {
      try {
        const items = await apiRequest<InterviewCalendarItem[]>(`${basePath}?${query.toString()}`);
        if (active) setState({ status: 'ready', key, items });
      } catch (error) {
        if (active) {
          setState({ status: 'error', key, message: getUserFacingError(error, t('loadError')) });
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [audience, companyId, range, requestKey, t]);

  const current = state.key === requestKey ? state : null;
  const items = current?.status === 'ready' ? current.items : null;

  const events = useMemo(
    () =>
      (items ?? []).map((item) => {
        const jobTitle = item.application.jobTitle;
        const base =
          audience === 'recruiter' && item.application.candidateName
            ? t('eventTitleRecruiter', {
                candidate: item.application.candidateName,
                job: jobTitle,
              })
            : jobTitle;
        const cancelled = item.status === 'CANCELLED';
        return {
          id: item.id,
          title: cancelled ? t('cancelledTitle', { title: base }) : base,
          start: new Date(item.startsAt),
          end: new Date(item.endsAt),
          readOnly: true,
          color: cancelled ? 'var(--muted-foreground)' : undefined,
          data: item,
        };
      }),
    [items, audience, t],
  );

  const i18n = useMemo(
    () => ({
      labels: {
        today: t('calendar.today'),
        previous: t('calendar.previous'),
        next: t('calendar.next'),
        addEvent: t('calendar.addEvent'),
        allDay: t('calendar.allDay'),
        more: (count: number) => t('calendar.more', { count }),
        noEvents: t('calendar.noEvents'),
        loading: t('calendar.loading'),
        event: t('calendar.event'),
        events: (count: number) => t('calendar.events', { count }),
        selectView: t('calendar.selectView'),
        week: (week: number) => t('calendar.week', { week }),
        goToDate: t('calendar.goToDate'),
        dropNotAllowed: t('calendar.dropNotAllowed'),
        continues: t('calendar.continues'),
        timeFrom: (time: string) => t('calendar.timeFrom', { time }),
        timeUntil: (time: string) => t('calendar.timeUntil', { time }),
        toggleDayEvents: (count: number) => t('calendar.events', { count }),
        moreCompact: (count: number) => t('calendar.moreCompact', { count }),
        timeRange: (from: string, to: string) => t('calendar.timeRange', { from, to }),
      },
      viewNames: {
        month: t('calendar.viewMonth'),
        week: t('calendar.viewWeek'),
        day: t('calendar.viewDay'),
        agenda: t('calendar.viewAgenda'),
      },
    }),
    [t],
  );

  const handleRangeChange = useCallback((info: { range: { start: Date; end: Date } }) => {
    setRange({ from: info.range.start, to: info.range.end });
  }, []);

  const openApplication = useCallback(
    (applicationId: string) => {
      router.push(
        audience === 'recruiter'
          ? `/recruiter/companies/${companyId}/applications/${applicationId}`
          : `/candidate/applications/${applicationId}`,
      );
    },
    [audience, companyId, router],
  );

  return (
    <>
      <PageHeader
        serif={audience === 'candidate'}
        title={t('title')}
        description={t(audience === 'candidate' ? 'candidateDescription' : 'recruiterDescription')}
      />
      {current?.status === 'error' ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{current.message}</span>
            <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <Frame>
        <FramePanel>
          <div className="flex flex-col gap-3">
            {range === null ? <Skeleton className="h-[640px] w-full" /> : null}
            <EventCalendar
              key={isMobile ? 'agenda' : 'week'}
              className={range === null ? 'hidden' : 'h-[640px]'}
              events={events}
              loading={current?.status !== 'ready' && current?.status !== 'error'}
              defaultView={isMobile ? 'agenda' : 'week'}
              views={['week', 'day', 'month', 'agenda']}
              timeZone={timeZone}
              locale={locale === 'vi' ? vi : enUS}
              weekStartsOn={1}
              interactions={{ drag: false, resize: false, selectSlot: false }}
              i18n={i18n}
              onRangeChange={handleRangeChange}
              onEventClick={(occurrence) => {
                const applicationId = occurrence.event.data?.application.id;
                if (applicationId) openApplication(applicationId);
              }}
            >
              <EventCalendarNav />
              <EventCalendarContent />
            </EventCalendar>
            {items && items.length === 0 ? (
              <PageEmptyState title={t('empty')} description={t('emptyDescription')} />
            ) : null}
            <p className="text-xs text-muted-foreground">{t('timezoneNote', { timeZone })}</p>
          </div>
        </FramePanel>
      </Frame>
    </>
  );
}
