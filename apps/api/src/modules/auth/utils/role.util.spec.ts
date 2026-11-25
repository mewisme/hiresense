import { describe, expect, it } from '@jest/globals';

import {
  getAccessibleWorkspaces,
  hasRoleAccess,
  parseAppRoles,
} from './role.util';

describe('parseAppRoles', () => {
  it('should parse valid roles', () => {
    expect(parseAppRoles(['CANDIDATE', 'RECRUITER'])).toEqual([
      'CANDIDATE',
      'RECRUITER',
    ]);
  });

  it('should allow an empty role list', () => {
    expect(parseAppRoles([])).toEqual([]);
  });

  it('should reject an unknown role', () => {
    expect(() => parseAppRoles(['CANDIDATE', 'SUPER_ADMIN'])).toThrow(
      'Unknown application role: SUPER_ADMIN',
    );
  });
});

describe('workspace capabilities', () => {
  it.each([
    [[], []],
    [['UNKNOWN'], []],
    [['CANDIDATE'], ['candidate']],
    [['RECRUITER'], ['candidate', 'recruiter']],
    [['ADMIN'], ['candidate', 'recruiter', 'admin']],
    [
      ['ADMIN', 'RECRUITER', 'CANDIDATE', 'ADMIN'],
      ['candidate', 'recruiter', 'admin'],
    ],
  ])('maps assigned roles %j without duplicates', (roles, expected) => {
    expect(getAccessibleWorkspaces(roles)).toEqual(expected);
  });

  it('does not treat company roles or unrecognized roles as global permissions', () => {
    expect(hasRoleAccess(['OWNER', 'REVIEWER', 'UNKNOWN'], 'CANDIDATE')).toBe(
      false,
    );
    expect(hasRoleAccess(['RECRUITER'], 'ADMIN')).toBe(false);
  });
});
