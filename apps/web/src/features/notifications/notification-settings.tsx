'use client';

import React, { useEffect, useState } from 'react';
import { Bell, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  NotificationPreferencesResponse,
  NotificationPushConfigResponse,
  NotificationWorkspace,
} from '@hiresense/types';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';
import { toast } from '@hiresense/ui/components/toast';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import {
  clearServiceWorkerBinding,
  getExistingSubscription,
  getPushPermission,
  hashEndpoint,
  isPushSupported,
  notifyServiceWorkerBinding,
  subscribeDeviceToPush,
} from '@/lib/web-push-client';

export function NotificationSettings({ workspaces }: { workspaces: NotificationWorkspace[] }) {
  const t = useTranslations('notifications');
  const tApp = useTranslations('appShell');
  const [preferences, setPreferences] = useState<NotificationPreferencesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<
    'checking' | 'unsupported' | 'denied' | 'bound' | 'unbound' | 'error'
  >('checking');
  const [bindingPush, setBindingPush] = useState(false);
  const [savingField, setSavingField] = useState<string | null>(null);
  const [pushCheckNonce, setPushCheckNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const prefs = await apiRequest<NotificationPreferencesResponse>(
          '/api/notifications/preferences',
        );
        if (!cancelled) setPreferences(prefs);
      } catch (loadError) {
        if (!cancelled) setError(getUserFacingError(loadError, t('settingsLoadFailed')));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // The browser subscription is device state; a failure here must not hide the preferences.
  useEffect(() => {
    let cancelled = false;
    async function check() {
      setPushStatus('checking');
      try {
        if (!isPushSupported()) {
          if (!cancelled) setPushStatus('unsupported');
          return;
        }
        if (getPushPermission() === 'denied') {
          if (!cancelled) setPushStatus('denied');
          return;
        }
        const existingNative = await getExistingSubscription();
        if (!existingNative) {
          if (!cancelled) setPushStatus('unbound');
          return;
        }
        const endpointHash = await hashEndpoint(existingNative.endpoint);
        const current = await apiRequest<{
          subscription: { id: string; active: boolean } | null;
        }>(`/api/notifications/push-subscriptions/current?endpointHash=${endpointHash}`);
        if (!cancelled) setPushStatus(current.subscription?.active ? 'bound' : 'unbound');
      } catch {
        if (!cancelled) setPushStatus('error');
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
  }, [pushCheckNonce]);

  async function handleTogglePush() {
    setBindingPush(true);
    try {
      if (pushStatus === 'bound') {
        const native = await getExistingSubscription();
        if (native) {
          const endpointHash = await hashEndpoint(native.endpoint);
          const current = await apiRequest<{ subscription: { id: string } | null }>(
            `/api/notifications/push-subscriptions/current?endpointHash=${endpointHash}`,
          );
          if (current.subscription?.id) {
            await apiRequest(`/api/notifications/push-subscriptions/${current.subscription.id}`, {
              method: 'DELETE',
            });
          }
        }
        await clearServiceWorkerBinding();
        setPushStatus('unbound');
        toast.add({ type: 'success', title: t('pushDisabledToast') });
      } else {
        const config = await apiRequest<NotificationPushConfigResponse>(
          '/api/notifications/push-config',
        );
        if (!config.enabled || !config.publicKey) {
          toast.add({ type: 'error', title: t('pushNotConfigured') });
          return;
        }

        const { subscription, nativeSubscription } = await subscribeDeviceToPush(config.publicKey);
        let bound: { id: string; bindingId: string };
        try {
          bound = await apiRequest<{ id: string; bindingId: string }>(
            '/api/notifications/push-subscriptions',
            {
              method: 'POST',
              body: JSON.stringify({
                origin: window.location.origin,
                subscription,
              }),
            },
          );
        } catch (registrationError) {
          // Remove only the browser subscription created by this attempt; the original
          // registration error is the one reported even if cleanup fails.
          await nativeSubscription.unsubscribe().catch(() => undefined);
          throw registrationError;
        }

        await notifyServiceWorkerBinding(bound.bindingId);
        setPushStatus('bound');
        toast.add({ type: 'success', title: t('pushEnabledToast') });
      }
    } catch (pushError: unknown) {
      if (getPushPermission() === 'denied') {
        setPushStatus('denied');
      }
      toast.add({
        type: 'error',
        title: getUserFacingError(pushError, t('pushUpdateFailed')),
      });
    } finally {
      setBindingPush(false);
    }
  }

  async function handleToggleEmail(workspace: NotificationWorkspace, currentValue: boolean) {
    setSavingField(`email_${workspace}`);
    try {
      const next = !currentValue;
      const updated = await apiRequest<NotificationPreferencesResponse>(
        '/api/notifications/preferences',
        {
          method: 'PUT',
          body: JSON.stringify({
            workspace,
            emailEnabled: next,
          }),
        },
      );
      setPreferences(updated);
    } catch (saveError) {
      toast.add({ type: 'error', title: getUserFacingError(saveError, t('emailUpdateFailed')) });
    } finally {
      setSavingField(null);
    }
  }

  async function handleToggleOperations(currentValue: boolean) {
    setSavingField('operations');
    try {
      const next = !currentValue;
      const updated = await apiRequest<NotificationPreferencesResponse>(
        '/api/notifications/preferences',
        {
          method: 'PUT',
          body: JSON.stringify({
            workspace: 'admin',
            operationsEnabled: next,
          }),
        },
      );
      setPreferences(updated);
    } catch (saveError) {
      toast.add({
        type: 'error',
        title: getUserFacingError(saveError, t('operationsUpdateFailed')),
      });
    } finally {
      setSavingField(null);
    }
  }

  async function handleTogglePushPreference(
    workspace: NotificationWorkspace,
    currentValue: boolean,
  ) {
    setSavingField(`push_${workspace}`);
    try {
      const updated = await apiRequest<NotificationPreferencesResponse>(
        '/api/notifications/preferences',
        {
          method: 'PUT',
          body: JSON.stringify({ workspace, pushEnabled: !currentValue }),
        },
      );
      setPreferences(updated);
    } catch (saveError) {
      toast.add({ type: 'error', title: getUserFacingError(saveError, t('pushUpdateFailed')) });
    } finally {
      setSavingField(null);
    }
  }

  if (loading) return <Skeleton className="h-64" />;
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  const isAdmin = workspaces.includes('admin');
  const pushConfigEnabled = preferences?.channels?.push.enabled ?? false;
  const emailConfigEnabled = preferences?.channels?.email.enabled ?? false;

  return (
    <Card id="notifications" className="scroll-mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bell className="size-4" />
          {t('preferences')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Item variant="outline">
          <ItemContent>
            <ItemTitle>
              {t('pushTitle')}
              {pushStatus === 'bound' ? (
                <Badge variant="success-light">
                  <Check /> {t('pushActive')}
                </Badge>
              ) : null}
            </ItemTitle>
            <ItemDescription>
              {pushStatus === 'unsupported'
                ? t('pushUnsupported')
                : pushStatus === 'denied'
                  ? t('pushDenied')
                  : t('pushDescription')}
            </ItemDescription>
            {pushStatus === 'error' ? (
              <p role="alert" className="text-sm text-destructive">
                {t('pushStatusCheckFailed')}
              </p>
            ) : null}
          </ItemContent>
          <ItemActions>
            {pushStatus === 'error' ? (
              <Button size="sm" variant="outline" onClick={() => setPushCheckNonce((n) => n + 1)}>
                {t('retryPushStatus')}
              </Button>
            ) : pushStatus === 'unsupported' || pushStatus === 'denied' ? (
              <Button size="sm" variant="outline" disabled>
                {t('disablePush')}
              </Button>
            ) : (
              <Button
                size="sm"
                variant={pushStatus === 'bound' ? 'outline' : 'default'}
                disabled={bindingPush || pushStatus === 'checking'}
                aria-pressed={pushStatus === 'bound'}
                onClick={handleTogglePush}
              >
                {bindingPush ? <Spinner /> : null}
                {pushStatus === 'bound' ? t('disablePush') : t('enablePush')}
              </Button>
            )}
          </ItemActions>
        </Item>

        <div className="flex flex-col gap-3">
          <h4 className="text-sm font-medium">{t('pushPreferences')}</h4>
          <ItemGroup className="gap-2">
            {workspaces.map((ws) => {
              const enabled = preferences?.globals[ws]?.pushEnabled ?? true;
              const saving = savingField === `push_${ws}`;
              const effective = pushConfigEnabled && pushStatus === 'bound' && enabled;
              return (
                <Item key={ws} variant="outline">
                  <ItemContent>
                    <ItemTitle className="capitalize">
                      {tApp(ws)}
                      {effective ? (
                        <Badge variant="success-light">
                          <Check /> {t('pushActive')}
                        </Badge>
                      ) : null}
                    </ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="sm"
                      variant={enabled ? 'outline' : 'secondary'}
                      disabled={saving}
                      aria-pressed={enabled}
                      aria-label={t('pushPreferenceLabel', { workspace: tApp(ws) })}
                      onClick={() => handleTogglePushPreference(ws, enabled)}
                    >
                      {saving ? <Spinner /> : null}
                      {enabled ? t('toggleOn') : t('toggleOff')}
                    </Button>
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
        </div>

        <div className="flex flex-col gap-3">
          <h4 className="text-sm font-medium">{t('importantEmails')}</h4>
          {!emailConfigEnabled ? (
            <p className="text-sm text-muted-foreground">{t('emailUnavailable')}</p>
          ) : null}
          <ItemGroup className="gap-2">
            {workspaces.map((ws) => {
              const preference = preferences?.globals[ws]?.emailEnabled ?? true;
              const enabled = emailConfigEnabled && preference;
              const saving = savingField === `email_${ws}`;
              return (
                <Item key={ws} variant="outline">
                  <ItemContent>
                    <ItemTitle className="capitalize">{tApp(ws)}</ItemTitle>
                    <ItemDescription>
                      {ws === 'candidate'
                        ? t('emailCandidateDescription')
                        : t('emailOtherDescription')}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="sm"
                      variant={enabled ? 'outline' : 'secondary'}
                      disabled={saving || !emailConfigEnabled}
                      aria-pressed={enabled}
                      aria-label={t('emailToggleLabel', { workspace: tApp(ws) })}
                      onClick={() => handleToggleEmail(ws, preference)}
                    >
                      {saving ? <Spinner /> : null}
                      {enabled ? t('toggleOn') : t('toggleOff')}
                    </Button>
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
        </div>

        {isAdmin ? (
          <div className="flex flex-col gap-3">
            <h4 className="text-sm font-medium">{t('operationsAlerts')}</h4>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>{t('operationsTitle')}</ItemTitle>
                <ItemDescription>{t('operationsDescription')}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  size="sm"
                  variant={preferences?.globals.admin?.operationsEnabled ? 'outline' : 'secondary'}
                  disabled={savingField === 'operations'}
                  aria-pressed={preferences?.globals.admin?.operationsEnabled ?? false}
                  aria-label={t('operationsToggleLabel')}
                  onClick={() =>
                    handleToggleOperations(preferences?.globals.admin?.operationsEnabled ?? false)
                  }
                >
                  {savingField === 'operations' ? <Spinner /> : null}
                  {preferences?.globals.admin?.operationsEnabled ? t('toggleOn') : t('toggleOff')}
                </Button>
              </ItemActions>
            </Item>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
