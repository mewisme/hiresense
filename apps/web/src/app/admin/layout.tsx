import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell/app-shell';
import { WorkspaceGate } from '@/components/app-shell/workspace-gate';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <WorkspaceGate workspace="admin">
      <AppShell role="admin">{children}</AppShell>
    </WorkspaceGate>
  );
}
