import { AppShell } from '@/components/app-shell/app-shell';
import { WorkspaceGate } from '@/components/app-shell/workspace-gate';

export default function RecruiterLayout({ children }: LayoutProps<'/recruiter'>) {
  return (
    <WorkspaceGate workspace="recruiter">
      <AppShell role="recruiter">{children}</AppShell>
    </WorkspaceGate>
  );
}
