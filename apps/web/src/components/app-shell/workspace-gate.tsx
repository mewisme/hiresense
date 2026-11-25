'use client';

import type { AppWorkspace } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { fetchMe, getUserFacingError, hasWorkspaceAccess, useAuthSession } from '@/lib/api-client';
import { resolveWorkspaceReturnPath } from '@/lib/workspace-navigation';

type Validation =
  | { workspace: AppWorkspace; status: 'verified'; userId: string }
  | { workspace: AppWorkspace; status: 'unavailable'; message: string };

function currentLoginPath() {
  return `/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
}

export function WorkspaceGate({
  workspace,
  children,
}: {
  workspace: AppWorkspace;
  children: React.ReactNode;
}) {
  const t = useTranslations('appShell');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const session = useAuthSession();
  const previousSession = useRef(session);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sessionUserId = session?.user.id ?? null;

  // A verified result belongs to one workspace and one user. When the authenticated user
  // changes, request a new validation (render-phase adjustment guarded by that identity change).
  if (validation?.status === 'verified' && sessionUserId && validation.userId !== sessionUserId) {
    setValidation(null);
    setAttempt((value) => value + 1);
  }

  // Validate on mount, workspace change, authenticated user change (via attempt) and explicit
  // retry only. Same-workspace navigation keeps verified children mounted.
  useEffect(() => {
    let active = true;
    void fetchMe({ force: true })
      .then((fresh) => {
        if (!active) return;
        if (!fresh) {
          router.replace(currentLoginPath());
        } else if (!hasWorkspaceAccess(fresh, workspace)) {
          router.replace(resolveWorkspaceReturnPath(fresh.user.workspaces ?? [], null));
        } else {
          setValidation({ workspace, status: 'verified', userId: fresh.user.id });
        }
      })
      .catch((error: unknown) => {
        if (active)
          setValidation({
            workspace,
            status: 'unavailable',
            message: getUserFacingError(error, t('workspaceUnavailableDescription')),
          });
      });
    return () => {
      active = false;
    };
  }, [attempt, router, t, workspace]);

  useEffect(() => {
    const previous = previousSession.current;
    previousSession.current = session;
    if (previous && !session) {
      router.replace(currentLoginPath());
      return;
    }
    if (validation?.status !== 'verified' || validation.workspace !== workspace || !session) return;
    if (!hasWorkspaceAccess(session, workspace)) {
      router.replace(resolveWorkspaceReturnPath(session.user.workspaces ?? [], null));
    }
  }, [router, session, validation, workspace]);

  const applicable = validation?.workspace === workspace ? validation : null;

  if (applicable?.status === 'unavailable') {
    return (
      <main
        className="mx-auto flex min-h-64 w-full max-w-lg flex-col items-start justify-center gap-4 p-6"
        aria-live="polite"
      >
        <h1 className="text-lg font-semibold">{t('workspaceUnavailable')}</h1>
        <p className="text-sm text-muted-foreground">{applicable.message}</p>
        <Button
          onClick={() => {
            setValidation(null);
            setAttempt((value) => value + 1);
          }}
        >
          {tCommon('retry')}
        </Button>
      </main>
    );
  }
  if (
    applicable?.status === 'verified' &&
    applicable.userId === session?.user.id &&
    hasWorkspaceAccess(session, workspace)
  )
    return children;
  return (
    <main className="space-y-4 p-6" aria-busy="true" aria-label={tCommon('loading')}>
      <Skeleton className="h-10 w-64 max-w-full" />
      <Skeleton className="h-64 w-full" />
    </main>
  );
}
