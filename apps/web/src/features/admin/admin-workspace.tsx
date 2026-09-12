'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { AppShell } from '@/components/app-shell/app-shell';
import { hasRole, useAuthSession } from '@/lib/api-client';

export function AdminWorkspace({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const session = useAuthSession();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const allowed = mounted && hasRole(session, 'ADMIN');

  useEffect(() => {
    if (mounted && !allowed) router.replace('/login');
  }, [allowed, mounted, router]);

  if (!allowed)
    return (
      <main className="space-y-4 p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </main>
    );

  return <AppShell role="admin">{children}</AppShell>;
}
