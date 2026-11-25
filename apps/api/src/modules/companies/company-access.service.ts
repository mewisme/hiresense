import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';

import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { hasRoleAccess } from '../auth/utils/role.util';
import {
  CompaniesRepository,
  type CompanyForAccess,
} from './repositories/companies.repository';
import {
  isCompanyMembershipRole,
  type CompanyMembershipRole,
} from './types/company-membership.type';

type DbClient = PrismaService | Prisma.TransactionClient;
export type CompanyActor = Pick<AuthenticatedUser, 'id' | 'roles'>;
export type CompanyAccess = {
  company: CompanyForAccess;
  membership: CompanyForAccess['memberships'][number] | null;
  scope: 'SYSTEM_ADMIN' | 'COMPANY_MEMBER';
};

@Injectable()
export class CompanyAccessService {
  constructor(private readonly companiesRepository: CompaniesRepository) {}

  async requireCompanyAccess(
    actor: CompanyActor,
    companyId: string,
    allowedRoles?: readonly CompanyMembershipRole[],
    db?: DbClient,
  ): Promise<CompanyAccess> {
    const company = await this.companiesRepository.findForAccess(
      companyId,
      actor.id,
      db,
    );
    const membership = company?.memberships[0] ?? null;
    if (hasRoleAccess(actor.roles, 'ADMIN')) {
      if (!company) throw new NotFoundException('Company not found');
      return { company, membership, scope: 'SYSTEM_ADMIN' };
    }
    if (!company || company.status !== 'ACTIVE' || !membership) {
      throw new ForbiddenException('Active company membership required');
    }
    if (!isCompanyMembershipRole(membership.role)) {
      throw new InternalServerErrorException('Unknown company membership role');
    }
    if (allowedRoles && !allowedRoles.includes(membership.role)) {
      throw new ForbiddenException('Insufficient company permission');
    }
    return { company, membership, scope: 'COMPANY_MEMBER' };
  }
}
