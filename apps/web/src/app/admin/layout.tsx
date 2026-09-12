import type { ReactNode } from 'react';
import { AdminWorkspace } from '@/features/admin/admin-workspace';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminWorkspace>{children}</AdminWorkspace>;
}
