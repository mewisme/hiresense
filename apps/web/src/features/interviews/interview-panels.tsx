'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, RotateCcw, X } from 'lucide-react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { apiRequest } from '@/lib/api-client';

interface CandidateInterview {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  cancelledAt: string | null;
}

interface RecruiterInterview extends CandidateInterview {
  applicationId: string;
  scheduledByUserId: string;
  interviewerUserId: string;
  createdAt: string;
  updatedAt: string;
  history: Array<{
    id: string;
    eventType: string;
    actorUserId: string;
    startsAt: string | null;
    endsAt: string | null;
    timezone: string | null;
    note: string | null;
    createdAt: string;
  }>;
}

function browserTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function toLocalInput(value: string) {
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(new Date(value));
}

function InterviewList({ interviews }: { interviews: CandidateInterview[] }) {
  if (interviews.length === 0)
    return <p className="text-sm text-muted-foreground">No interviews scheduled yet.</p>;

  return (
    <div className="divide-y rounded-lg border">
      {interviews.map((interview) => (
        <div
          key={interview.id}
          className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
        >
          <div className="min-w-0">
            <p className="font-medium">
              {formatDateTime(interview.startsAt, interview.timezone)} –{' '}
              {formatDateTime(interview.endsAt, interview.timezone)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{interview.timezone}</p>
          </div>
          <Badge variant="outline">{interview.status}</Badge>
        </div>
      ))}
    </div>
  );
}

export function CandidateInterviewPanel({ applicationId }: { applicationId: string }) {
  const [interviews, setInterviews] = useState<CandidateInterview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const next = await apiRequest<CandidateInterview[]>(
          `/api/candidates/me/applications/${applicationId}/interviews`,
        );
        if (!cancelled) setInterviews(next);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load interviews.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [applicationId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Interviews</CardTitle>
        <CardDescription>
          Scheduled interview times use the timezone selected by the recruiter.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Loading interviews
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : (
          <InterviewList interviews={interviews} />
        )}
      </CardContent>
    </Card>
  );
}

export function RecruiterInterviewPanel({
  companyId,
  applicationId,
  canManage,
}: {
  companyId: string;
  applicationId: string;
  canManage: boolean;
}) {
  const [interviews, setInterviews] = useState<RecruiterInterview[]>([]);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timezone = browserTimezone();
  const basePath = `/api/companies/${companyId}/applications/${applicationId}/interviews`;

  async function refresh() {
    try {
      setInterviews(await apiRequest<RecruiterInterview[]>(basePath));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load interviews.');
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const next = await apiRequest<RecruiterInterview[]>(basePath);
        if (!cancelled) setInterviews(next);
      } catch (loadError) {
        if (!cancelled)
          setError(loadError instanceof Error ? loadError.message : 'Unable to load interviews.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [basePath]);

  function resetForm() {
    setEditingId(null);
    setStartsAt('');
    setEndsAt('');
  }

  async function save() {
    if (!startsAt || !endsAt) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(editingId ? `${basePath}/${editingId}` : basePath, {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          timezone,
        }),
      });
      toast.add({
        type: 'success',
        title: editingId ? 'Interview rescheduled' : 'Interview scheduled',
      });
      resetForm();
      await refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save interview.');
    } finally {
      setSaving(false);
    }
  }

  async function cancel(interviewId: string) {
    if (!window.confirm('Cancel this interview?')) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`${basePath}/${interviewId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      toast.add({ type: 'success', title: 'Interview cancelled' });
      if (editingId === interviewId) resetForm();
      await refresh();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel interview.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Interviews</CardTitle>
        <CardDescription>
          Schedule interviews without changing recruitment stage automatically. Times use {timezone}
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Loading interviews
          </div>
        ) : interviews.length === 0 ? (
          <p className="text-sm text-muted-foreground">No interviews scheduled yet.</p>
        ) : (
          <div className="divide-y rounded-lg border">
            {interviews.map((interview) => (
              <div
                key={interview.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">
                      {formatDateTime(interview.startsAt, interview.timezone)} –{' '}
                      {formatDateTime(interview.endsAt, interview.timezone)}
                    </p>
                    <Badge variant="outline">{interview.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{interview.timezone}</p>
                </div>
                {canManage && interview.status === 'SCHEDULED' ? (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingId(interview.id);
                        setStartsAt(toLocalInput(interview.startsAt));
                        setEndsAt(toLocalInput(interview.endsAt));
                      }}
                    >
                      <RotateCcw /> Reschedule
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => void cancel(interview.id)}
                    >
                      <X /> Cancel
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {canManage ? (
          <div className="rounded-lg border p-4">
            <div className="mb-4 flex items-center gap-2">
              <CalendarClock className="size-4" />
              <p className="font-medium">
                {editingId ? 'Reschedule interview' : 'Schedule interview'}
              </p>
            </div>
            <FieldGroup>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="interviewStartsAt">Starts</FieldLabel>
                  <Input
                    id="interviewStartsAt"
                    type="datetime-local"
                    value={startsAt}
                    onChange={(event) => setStartsAt(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="interviewEndsAt">Ends</FieldLabel>
                  <Input
                    id="interviewEndsAt"
                    type="datetime-local"
                    value={endsAt}
                    onChange={(event) => setEndsAt(event.target.value)}
                  />
                </Field>
              </div>
              <div className="flex items-center gap-2">
                <Button disabled={saving || !startsAt || !endsAt} onClick={() => void save()}>
                  {saving ? <Spinner /> : <CalendarClock />}
                  {editingId ? 'Save new time' : 'Schedule interview'}
                </Button>
                {editingId ? (
                  <Button variant="ghost" disabled={saving} onClick={resetForm}>
                    Cancel edit
                  </Button>
                ) : null}
              </div>
            </FieldGroup>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            This application is closed. Existing interview history remains visible.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
