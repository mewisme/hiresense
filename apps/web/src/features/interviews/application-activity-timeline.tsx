'use client';

import { useEffect, useState } from 'react';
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
import { apiRequest } from '@/lib/api-client';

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

function eventTitle(event: ApplicationActivityEvent) {
  if (event.kind === 'STAGE' && event.stage) {
    return event.stage.from
      ? `${event.stage.from.name} to ${event.stage.to.name}`
      : `Application entered ${event.stage.to.name}`;
  }
  if (event.eventType === 'INTERVIEW_SCHEDULED') return 'Interview scheduled';
  if (event.eventType === 'INTERVIEW_RESCHEDULED') return 'Interview rescheduled';
  if (event.eventType === 'INTERVIEW_CANCELLED') return 'Interview cancelled';
  return 'Interview updated';
}

function interviewSchedule(interview: ActivityInterview | null) {
  if (!interview?.startsAt || !interview.endsAt || !interview.timezone) return null;
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: interview.timezone,
  });
  return `${formatter.format(new Date(interview.startsAt))} – ${formatter.format(
    new Date(interview.endsAt),
  )} (${interview.timezone})`;
}

export function ApplicationActivityTimeline({ endpoint }: { endpoint: string }) {
  const [events, setEvents] = useState<ApplicationActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const next = await apiRequest<ApplicationActivityEvent[]>(endpoint);
        if (!cancelled) setEvents(next);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load activity.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
        <CardDescription>
          Recruitment stage and interview history for this application.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Loading activity
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No activity yet.</p>
        ) : (
          <div className="divide-y rounded-lg border">
            {events.map((event) => {
              const schedule = interviewSchedule(event.interview);
              return (
                <div key={event.id} className="flex gap-3 p-4">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                    {event.kind === 'STAGE' ? (
                      <GitCommitHorizontal className="size-4" />
                    ) : (
                      <CalendarClock className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <p className="font-medium">{eventTitle(event)}</p>
                      <time className="shrink-0 text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat(undefined, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }).format(new Date(event.occurredAt))}
                      </time>
                    </div>
                    {schedule ? (
                      <p className="mt-1 text-sm text-muted-foreground">{schedule}</p>
                    ) : null}
                    {event.actor ? (
                      <p className="mt-1 text-xs text-muted-foreground">By {event.actor.email}</p>
                    ) : null}
                    {event.note ? <p className="mt-2 text-sm">{event.note}</p> : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
