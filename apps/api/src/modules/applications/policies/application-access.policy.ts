import type { CompanyMembershipRole } from '../../companies/types/company-membership.type';

export const APPLICATION_VIEW_MEMBERSHIP_ROLES = [
  'OWNER',
  'ADMIN',
  'RECRUITER',
  'REVIEWER',
] as const satisfies readonly CompanyMembershipRole[];

export const APPLICATION_MANAGE_MEMBERSHIP_ROLES = [
  'OWNER',
  'ADMIN',
  'RECRUITER',
] as const satisfies readonly CompanyMembershipRole[];
