'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, GitCommitHorizontal } from 'lucide-react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Spinner } from '@hiresense/ui/components/spinner';
import {
  Timeline,
  TimelineContent,
  TimelineDate,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
} from '@/components/reui/timeline';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

interface ActivityStage {
  from: { id: string; code: string; name: string } | null;
  to: { id: string; code: string; name: string };
}

interface ActivityInterview {
  id: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
}

interface ApplicationActivityEvent {
  id: string;
  kind: 'STAGE' | 'INTERVIEW';
  eventType: string;
  occurredAt: string;
  stage: ActivityStage | null;
  interview: ActivityInterview | null;
  actor?: { id: string; email: string } | null;
  note?: string | null;
}

export function ApplicationActivityTimeline({
  endpoint,
  refreshToken,
  embedded = false,
}: {
  endpoint: string;
  refreshToken?: number;
  embedded?: boolean;
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const [events, setEvents] = useState<ApplicationActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  function eventTitle(event: ApplicationActivityEvent) {
    if (event.kind === 'STAGE' && event.stage) {
      const to = labels.recruitmentStage(event.stage.to.code, event.stage.to.name);
      return event.stage.from
        ? t('stageTransition', {
            from: labels.recruitmentStage(event.stage.from.code, event.stage.from.name),
            to,
          })
        : t('stageEntered', { stage: to });
    }
    if (event.eventType === 'INTERVIEW_SCHEDULED') return t('interviewScheduledEvent');
    if (event.eventType === 'INTERVIEW_RESCHEDULED') return t('interviewRescheduledEvent');
    if (event.eventType === 'INTERVIEW_CANCELLED') return t('interviewCancelledEvent');
    if (event.eventType === 'INTERVIEW_CONFIRMED') return t('interviewConfirmedEvent');
    return t('interviewUpdatedEvent');
  }

  function interviewSchedule(interview: ActivityInterview | null) {
    if (!interview?.startsAt || !interview.endsAt || !interview.timezone) return null;
    return t('scheduleRange', {
      start: format.dateTime(interview.startsAt, interview.timezone),
      end: format.dateTime(interview.endsAt, interview.timezone),
      timezone: interview.timezone,
    });
  }

  const loadedEndpointRef = useRef<string | null>(null);
  const fetchActivity = useCallback(
    async (signal: AbortSignal) => {
      const next = await apiRequest<ApplicationActivityEvent[]>(endpoint, { signal });
      if (!signal.aborted) {
        setEvents(next);
        setError(null);
      }
    },
    [endpoint],
  );

  useEffect(() => {
    const controller = new AbortController();
    // Only the first load of an endpoint shows the loading state; token bumps reload silently.
    if (loadedEndpointRef.current !== endpoint) setLoading(true);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; state is set when the request starts
    fetchActivity(controller.signal)
      .then(() => {
        loadedEndpointRef.current = endpoint;
      })
      .catch((loadError) => {
        if (!controller.signal.aborted)
          setError(getUserFacingError(loadError, t('loadActivityError')));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, refreshToken, fetchActivity]);

  const applicationId = /\/applications\/([^/?#]+)\/activity(?:[?#]|$)/.exec(endpoint)?.[1];
  useRealtimeInvalidation({
    key: `application-activity:${endpoint}`,
    topics: applicationId ? [`application:${applicationId}`] : [],
    resources: ['activity'],
    entityId: applicationId,
    mode: 'collection',
    enabled: Boolean(applicationId),
    refresh: fetchActivity,
  });

  const body = loading ? (
    <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner /> {t('loadingActivity')}
    </div>
  ) : error ? (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : events.length === 0 ? (
    <p className="text-sm text-muted-foreground">{t('noActivity')}</p>
  ) : (
    <Timeline value={events.length} className="pl-2">
      {events.map((event, index) => {
        const schedule = interviewSchedule(event.interview);
        const Icon = event.kind === 'STAGE' ? GitCommitHorizontal : CalendarClock;
        return (
          <TimelineItem key={event.id} step={index + 1}>
            <TimelineHeader>
              <TimelineDate render={<time dateTime={event.occurredAt} />}>
                {format.dateTime(event.occurredAt)}
              </TimelineDate>
              <TimelineTitle className="flex items-center gap-1.5">
                <Icon className="size-3.5 text-muted-foreground" />
                {eventTitle(event)}
              </TimelineTitle>
            </TimelineHeader>
            <TimelineIndicator />
            <TimelineSeparator />
            {schedule || event.actor || event.note ? (
              <TimelineContent className="mt-1 flex flex-col gap-1 text-xs">
                {schedule ? <p>{schedule}</p> : null}
                {event.actor ? <p>{t('byActor', { email: event.actor.email })}</p> : null}
                {event.note ? (
                  <p className="border-l-2 border-border pl-2 text-foreground">{event.note}</p>
                ) : null}
              </TimelineContent>
            ) : null}
          </TimelineItem>
        );
      })}
    </Timeline>
  );

  if (embedded) return body;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('activityTitle')}</CardTitle>
        <CardDescription>{t('activityDescription')}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
