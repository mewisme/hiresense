import type { Prisma } from '../../generated/prisma/client';
import { hasRoleAccess } from '../auth/utils/role.util';
import type { CompanyActor } from './company-access.service';
import type { CompanyMembershipRole } from './types/company-membership.type';

/** Match requireCompanyAccess: global administrators also see suspended companies. */
export function buildCompanyReadWhere(
  actor: CompanyActor,
  allowedRoles: readonly CompanyMembershipRole[],
): Prisma.CompanyWhereInput {
  if (hasRoleAccess(actor.roles, 'ADMIN')) return { deletedAt: null };
  return {
    deletedAt: null,
    status: 'ACTIVE',
    memberships: {
      some: {
        userId: actor.id,
        status: 'ACTIVE',
        role: { in: [...allowedRoles] },
      },
    },
  };
}
