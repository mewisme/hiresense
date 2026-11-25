'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { SlidersHorizontal } from 'lucide-react';
import type { JobPersonalizationPreferences } from '@hiresense/types';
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
import { Button } from '@hiresense/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@hiresense/ui/components/dialog';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Switch } from '@hiresense/ui/components/switch';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

const PREFERENCES_PATH = '/api/candidates/me/jobs/preferences';

/** Candidate-only controls for how /jobs learns from search activity. */
export function JobPersonalizationSettings({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations('public.jobs.personalization');
  const [open, setOpen] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [preferences, setPreferences] = useState<JobPersonalizationPreferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [loadToken, setLoadToken] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function load() {
      try {
        const next = await apiRequest<JobPersonalizationPreferences>(PREFERENCES_PATH, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setLoadError(null);
        setPreferences(next);
      } catch (error) {
        if (!controller.signal.aborted)
          setLoadError(getUserFacingError(error, t('settingsLoadError')));
      }
    }
    void load();
    return () => controller.abort();
  }, [open, loadToken, t]);

  function changeOpen(next: boolean) {
    if (next) {
      setPreferences(null);
      setActionError(null);
    }
    setOpen(next);
  }

  async function changeLearning(enabled: boolean) {
    setPending(true);
    setActionError(null);
    try {
      const next = await apiRequest<JobPersonalizationPreferences>(PREFERENCES_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activityLearningEnabled: enabled }),
      });
      setPreferences(next);
      onChanged();
    } catch (error) {
      setActionError(getUserFacingError(error, t('settingsSaveError')));
    } finally {
      setPending(false);
    }
  }

  async function resetHistory() {
    setPending(true);
    setActionError(null);
    try {
      await apiRequest<void>('/api/candidates/me/jobs/history', { method: 'DELETE' });
      setConfirmingReset(false);
      setPreferences(null);
      setLoadToken((value) => value + 1);
      onChanged();
    } catch (error) {
      setConfirmingReset(false);
      setActionError(getUserFacingError(error, t('resetError')));
    } finally {
      setPending(false);
    }
  }

  const available = preferences?.available === true;

  return (
    <>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger
          render={
            <Button variant="outline" size="sm">
              <SlidersHorizontal />
              {t('customize')}
            </Button>
          }
        />
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settingsTitle')}</DialogTitle>
            <DialogDescription>{t('settingsDescription')}</DialogDescription>
          </DialogHeader>
          {loadError ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoadError(null);
                  setLoadToken((value) => value + 1);
                }}
              >
                {t('retry')}
              </Button>
            </div>
          ) : preferences === null ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-10" />
              <Skeleton className="h-8 w-40" />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {!available ? (
                <p className="text-sm text-muted-foreground">{t('noProfile')}</p>
              ) : null}
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-medium" id="job-activity-learning-label">
                    {t('learnFromActivity')}
                  </p>
                  <p className="text-xs text-muted-foreground">{t('learnFromActivityHint')}</p>
                </div>
                <Switch
                  aria-labelledby="job-activity-learning-label"
                  checked={preferences.activityLearningEnabled}
                  disabled={!available || pending}
                  onCheckedChange={(checked) => void changeLearning(checked)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!available || pending}
                  onClick={() => setConfirmingReset(true)}
                >
                  {t('resetHistory')}
                </Button>
                <p className="text-xs text-muted-foreground">{t('retention')}</p>
              </div>
              {actionError ? <p className="text-sm text-destructive">{actionError}</p> : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmingReset} onOpenChange={setConfirmingReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('resetTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('resetDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                void resetHistory();
              }}
            >
              {pending ? t('resetting') : t('confirmReset')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
