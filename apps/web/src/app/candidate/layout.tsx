import { AppShell } from '@/components/app-shell/app-shell';
import { WorkspaceGate } from '@/components/app-shell/workspace-gate';

export default function CandidateLayout({ children }: LayoutProps<'/candidate'>) {
  return (
    <WorkspaceGate workspace="candidate">
      <AppShell role="candidate">{children}</AppShell>
    </WorkspaceGate>
  );
}
