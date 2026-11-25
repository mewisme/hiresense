import type { AppWorkspace } from '@hiresense/types';

import { isAppRole, type AppRole } from '../types/role.type';

export function parseAppRoles(roleCodes: string[]): AppRole[] {
  const roles: AppRole[] = [];

  for (const roleCode of roleCodes) {
    if (!isAppRole(roleCode)) {
      throw new Error(`Unknown application role: ${roleCode}`);
    }

    roles.push(roleCode);
  }

  return roles;
}

export function hasRoleAccess(
  roles: readonly string[],
  requiredRole: AppRole,
): boolean {
  return (
    roles.includes('ADMIN') ||
    (requiredRole === 'RECRUITER' && roles.includes('RECRUITER')) ||
    (requiredRole === 'CANDIDATE' &&
      (roles.includes('CANDIDATE') || roles.includes('RECRUITER')))
  );
}

export function getAccessibleWorkspaces(
  roles: readonly string[],
): AppWorkspace[] {
  const workspaces: AppWorkspace[] = [];
  if (hasRoleAccess(roles, 'CANDIDATE')) workspaces.push('candidate');
  if (hasRoleAccess(roles, 'RECRUITER')) workspaces.push('recruiter');
  if (hasRoleAccess(roles, 'ADMIN')) workspaces.push('admin');
  return workspaces;
}
