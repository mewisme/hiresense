import { describe, expect, it } from '@jest/globals';

import {
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

import { CompanyAccessService } from './company-access.service';

import type { CompaniesRepository } from './repositories/companies.repository';

describe('CompanyAccessService', () => {
  const recruiter = { id: 1n, roles: ['RECRUITER'] as const };
  const admin = { id: 2n, roles: ['ADMIN'] as const };
  const owner = {
    id: 3n,
    publicId: 'Membership01',
    role: 'OWNER',
    status: 'ACTIVE',
  };
  function createService(company: Record<string, unknown> | null) {
    return new CompanyAccessService({
      findForAccess: async () => company,
    } as never as CompaniesRepository);
  }

  it('returns the real membership for an active company member', async () => {
    const company = { id: 7n, status: 'ACTIVE', memberships: [owner] };
    expect(
      await createService(company).requireCompanyAccess(
        recruiter,
        'Company00001',
        ['OWNER'],
      ),
    ).toEqual({ company, membership: owner, scope: 'COMPANY_MEMBER' });
  });

  it.each(['ACTIVE', 'SUSPENDED', 'ARCHIVED'])(
    'allows system Admin on %s company without membership',
    async (status) => {
      const company = { id: 7n, status, memberships: [] };
      expect(
        await createService(company).requireCompanyAccess(
          admin,
          'Company00001',
          ['OWNER'],
        ),
      ).toEqual({ company, membership: null, scope: 'SYSTEM_ADMIN' });
    },
  );

  it('does not let a Reviewer membership reduce global Admin access', async () => {
    const membership = { ...owner, role: 'REVIEWER' };
    const company = { id: 7n, status: 'ACTIVE', memberships: [membership] };
    expect(
      await createService(company).requireCompanyAccess(admin, 'Company00001', [
        'OWNER',
      ]),
    ).toEqual({ company, membership, scope: 'SYSTEM_ADMIN' });
  });

  it('does not invent an active membership for suspended/left Admin members', async () => {
    const result = await createService({
      status: 'ACTIVE',
      memberships: [],
    }).requireCompanyAccess(admin, 'Company00001');
    expect(result.membership).toBeNull();
  });

  it('returns 404 to Admin for a missing or soft-deleted company', async () => {
    await expect(
      createService(null).requireCompanyAccess(admin, 'Company00001'),
    ).rejects.toThrow(NotFoundException);
  });

  it.each([
    null,
    { status: 'ACTIVE', memberships: [] },
    { status: 'SUSPENDED', memberships: [owner] },
    { status: 'ARCHIVED', memberships: [owner] },
  ])(
    'rejects regular recruiter access without active company and membership',
    async (company) => {
      await expect(
        createService(company).requireCompanyAccess(recruiter, 'Company00001'),
      ).rejects.toThrow('Active company membership required');
    },
  );

  it('preserves company Reviewer read-only access', async () => {
    const service = createService({
      status: 'ACTIVE',
      memberships: [{ ...owner, role: 'REVIEWER' }],
    });
    expect(
      (
        await service.requireCompanyAccess(recruiter, 'Company00001', [
          'REVIEWER',
        ])
      ).scope,
    ).toBe('COMPANY_MEMBER');
    await expect(
      service.requireCompanyAccess(recruiter, 'Company00001', [
        'OWNER',
        'ADMIN',
        'RECRUITER',
      ]),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects an unknown stored company role', async () => {
    await expect(
      createService({
        status: 'ACTIVE',
        memberships: [{ ...owner, role: 'UNKNOWN' }],
      }).requireCompanyAccess(recruiter, 'Company00001'),
    ).rejects.toThrow(InternalServerErrorException);
  });
});
