'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, RotateCcw, X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@hiresense/ui/components/alert-dialog';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { StatusBadge } from '@/components/page/status-badge';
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
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

interface CandidateInterview {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  scheduleRevision: number;
  candidateConfirmedRevision: number | null;
  candidateConfirmedAt: string | null;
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

const interviewStatusKeys: Record<
  string,
  | 'interviewStatusScheduled'
  | 'interviewStatusCancelled'
  | 'interviewStatusCompleted'
  | 'interviewStatusRescheduled'
> = {
  SCHEDULED: 'interviewStatusScheduled',
  CANCELLED: 'interviewStatusCancelled',
  COMPLETED: 'interviewStatusCompleted',
  RESCHEDULED: 'interviewStatusRescheduled',
};

function InterviewList({
  interviews,
  onConfirm,
  confirmingId,
}: {
  interviews: CandidateInterview[];
  onConfirm?: (interviewId: string, revision: number) => Promise<void>;
  confirmingId?: string | null;
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  if (interviews.length === 0)
    return <p className="text-sm text-muted-foreground">{t('noInterviews')}</p>;

  return (
    <div className="flex flex-col divide-y">
      {interviews.map((interview) => {
        const isConfirmed =
          interview.status === 'SCHEDULED' &&
          interview.candidateConfirmedRevision === interview.scheduleRevision &&
          interview.candidateConfirmedAt !== null;
        const needsReconfirmation =
          interview.status === 'SCHEDULED' &&
          interview.candidateConfirmedAt !== null &&
          interview.candidateConfirmedRevision !== interview.scheduleRevision;
        const canConfirm = interview.status === 'SCHEDULED' && !isConfirmed && onConfirm;

        return (
          <div
            key={interview.id}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <div className="min-w-0">
              <p className="font-medium">
                {format.dateTime(interview.startsAt, interview.timezone)} –{' '}
                {format.dateTime(interview.endsAt, interview.timezone)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{interview.timezone}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isConfirmed ? (
                <Badge variant="primary-light">{t('interviewConfirmed')}</Badge>
              ) : needsReconfirmation ? (
                <Badge variant="warning-light">{t('interviewReconfirmationNeeded')}</Badge>
              ) : null}
              <StatusBadge
                status={interview.status}
                label={t(interviewStatusKeys[interview.status] ?? 'interviewStatusScheduled')}
              />
              {canConfirm ? (
                <Button
                  size="sm"
                  disabled={confirmingId === interview.id}
                  onClick={() => onConfirm(interview.id, interview.scheduleRevision)}
                >
                  {confirmingId === interview.id ? <Spinner /> : null}
                  {t('confirmInterview')}
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CandidateInterviewPanel({
  applicationId,
  refreshToken,
  onUpdated,
}: {
  applicationId: string;
  refreshToken?: number;
  onUpdated?: () => void;
}) {
  const t = useTranslations('matching');
  const [interviews, setInterviews] = useState<CandidateInterview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const loadedForRef = useRef<string | null>(null);
  const fetchInterviews = useCallback(
    async (signal: AbortSignal) => {
      const next = await apiRequest<CandidateInterview[]>(
        `/api/candidates/me/applications/${applicationId}/interviews`,
        { signal },
      );
      if (!signal.aborted) {
        setInterviews(next);
        setError(null);
      }
    },
    [applicationId],
  );

  useEffect(() => {
    const controller = new AbortController();
    // Only the first load of an application shows the loading state; token bumps reload silently.
    if (loadedForRef.current !== applicationId) {
      setLoading(true);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; state is set when the request starts
    fetchInterviews(controller.signal)
      .then(() => {
        loadedForRef.current = applicationId;
      })
      .catch((loadError) => {
        if (!controller.signal.aborted)
          setError(getUserFacingError(loadError, t('loadInterviewsError')));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId, refreshToken, fetchInterviews]);

  useRealtimeInvalidation({
    key: `application-interviews:candidate:${applicationId}`,
    topics: [`application:${applicationId}`],
    resources: ['interviews'],
    entityId: applicationId,
    mode: 'collection',
    refresh: fetchInterviews,
  });

  async function handleConfirm(interviewId: string, revision: number) {
    setConfirmingId(interviewId);
    try {
      const updated = await apiRequest<CandidateInterview>(
        `/api/candidates/me/applications/${applicationId}/interviews/${interviewId}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ scheduleRevision: revision }),
        },
      );
      setInterviews((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      toast.add({ type: 'success', title: t('confirmInterviewSuccess') });
      onUpdated?.();
    } catch (confirmError) {
      toast.add({
        type: 'error',
        title: getUserFacingError(confirmError, t('confirmInterviewError')),
      });
    } finally {
      setConfirmingId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('interviewsTitle')}</CardTitle>
        <CardDescription>{t('interviewsCandidateDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> {t('loadingInterviews')}
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : (
          <InterviewList
            interviews={interviews}
            onConfirm={handleConfirm}
            confirmingId={confirmingId}
          />
        )}
      </CardContent>
    </Card>
  );
}

export function RecruiterInterviewPanel({
  companyId,
  applicationId,
  canManage,
  refreshToken,
  onUpdated,
  embedded = false,
}: {
  companyId: string;
  applicationId: string;
  canManage: boolean;
  refreshToken?: number;
  onUpdated?: () => void;
  embedded?: boolean;
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const [interviews, setInterviews] = useState<RecruiterInterview[]>([]);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timezone = browserTimezone();
  const basePath = `/api/companies/${companyId}/applications/${applicationId}/interviews`;

  async function refresh() {
    try {
      setInterviews(await apiRequest<RecruiterInterview[]>(basePath));
      setError(null);
    } catch (loadError) {
      setError(getUserFacingError(loadError, t('loadInterviewsError')));
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const next = await apiRequest<RecruiterInterview[]>(basePath);
        if (!cancelled) {
          setInterviews(next);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('loadInterviewsError')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [basePath, refreshToken]);

  // Another actor's schedule change reloads only the list; the form draft and dialogs stay put.
  useRealtimeInvalidation({
    key: `application-interviews:recruiter:${companyId}:${applicationId}`,
    topics: [`application:${applicationId}`],
    resources: ['interviews'],
    entityId: applicationId,
    mode: 'collection',
    refresh: async (signal) => {
      const next = await apiRequest<RecruiterInterview[]>(basePath, { signal });
      if (!signal.aborted) setInterviews(next);
    },
  });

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
        title: editingId ? t('interviewRescheduled') : t('interviewScheduled'),
      });
      resetForm();
      await refresh();
      onUpdated?.();
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('saveInterviewError')));
    } finally {
      setSaving(false);
    }
  }

  async function cancel(interviewId: string) {
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`${basePath}/${interviewId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      toast.add({ type: 'success', title: t('interviewCancelledToast') });
      if (editingId === interviewId) resetForm();
      setCancellingId(null);
      await refresh();
      onUpdated?.();
    } catch (cancelError) {
      setError(getUserFacingError(cancelError, t('cancelInterviewError')));
    } finally {
      setSaving(false);
    }
  }

  const Shell = embedded ? 'div' : Card;
  const Body = embedded ? 'div' : CardContent;
  return (
    <Shell>
      {embedded ? (
        <p className="mb-4 text-xs text-muted-foreground">
          {t('interviewsRecruiterDescription', { timezone })}
        </p>
      ) : (
        <CardHeader>
          <CardTitle>{t('interviewsTitle')}</CardTitle>
          <CardDescription>{t('interviewsRecruiterDescription', { timezone })}</CardDescription>
        </CardHeader>
      )}
      <Body className="flex flex-col gap-5">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> {t('loadingInterviews')}
          </div>
        ) : interviews.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noInterviews')}</p>
        ) : (
          <div className="flex flex-col divide-y">
            {interviews.map((interview) => (
              <div
                key={interview.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">
                      {format.dateTime(interview.startsAt, interview.timezone)} –{' '}
                      {format.dateTime(interview.endsAt, interview.timezone)}
                    </p>
                    <StatusBadge
                      status={interview.status}
                      label={t(interviewStatusKeys[interview.status] ?? 'interviewStatusScheduled')}
                    />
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
                      <RotateCcw /> {t('reschedule')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => setCancellingId(interview.id)}
                    >
                      <X /> {t('cancel')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {canManage ? (
          <div className="border-t pt-4">
            <div className="mb-4 flex items-center gap-2">
              <CalendarClock className="size-4" />
              <p className="font-medium">
                {editingId ? t('rescheduleInterviewTitle') : t('scheduleInterviewTitle')}
              </p>
            </div>
            <FieldGroup>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="interviewStartsAt">{t('startsLabel')}</FieldLabel>
                  <Input
                    id="interviewStartsAt"
                    type="datetime-local"
                    value={startsAt}
                    onChange={(event) => setStartsAt(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="interviewEndsAt">{t('endsLabel')}</FieldLabel>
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
                  {editingId ? t('saveNewTime') : t('scheduleInterview')}
                </Button>
                {editingId ? (
                  <Button variant="ghost" disabled={saving} onClick={resetForm}>
                    {t('cancelEdit')}
                  </Button>
                ) : null}
              </div>
            </FieldGroup>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('closedApplicationNote')}</p>
        )}
        <AlertDialog
          open={Boolean(cancellingId)}
          onOpenChange={(open) => {
            if (!open) setCancellingId(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('cancelInterviewTitle')}</AlertDialogTitle>
              <AlertDialogDescription>{t('cancelInterviewDescription')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={saving} onClick={() => setCancellingId(null)}>
                {t('keepInterview')}
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={saving}
                onClick={() => {
                  if (cancellingId) void cancel(cancellingId);
                }}
              >
                {saving ? <Spinner /> : null}
                {t('confirmCancellation')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Body>
    </Shell>
  );
}
