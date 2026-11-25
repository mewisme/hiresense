import type { AppWorkspace } from '@hiresense/types';
import { safeReturnPath } from './safe-url';

export function getDefaultWorkspace(workspaces: readonly AppWorkspace[]): AppWorkspace | null {
  if (workspaces.includes('admin')) return 'admin';
  if (workspaces.includes('recruiter')) return 'recruiter';
  if (workspaces.includes('candidate')) return 'candidate';
  return null;
}

export function resolveWorkspaceReturnPath(
  workspaces: readonly AppWorkspace[],
  returnTo: string | null,
): string {
  const defaultWorkspace = getDefaultWorkspace(workspaces);
  const fallback = defaultWorkspace ? `/${defaultWorkspace}` : '/';
  const target = safeReturnPath(returnTo, '');
  if (!target) return fallback;
  let segment: string;
  try {
    const pathname = decodeURIComponent(new URL(target, 'http://localhost').pathname);
    segment = new URL(pathname, 'http://localhost').pathname.split('/')[1] ?? '';
  } catch {
    return fallback;
  }
  if (segment === 'login') return fallback;
  if (
    (segment === 'candidate' || segment === 'recruiter' || segment === 'admin') &&
    !workspaces.includes(segment)
  )
    return fallback;
  return target;
}
