import { describe, expect, it } from '@jest/globals';
import { buildCompanyLogoUrl } from './company-logo-url.util';

const sha = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

describe('buildCompanyLogoUrl', () => {
  it('builds a versioned public logo url from the file hash', () => {
    expect(
      buildCompanyLogoUrl({
        publicId: '01K50M2ABC12',
        logoFileObjectId: 5n,
        logoFile: { sha256: sha },
        logoSourceUrl: null,
      }),
    ).toBe('/api/public/companies/01K50M2ABC12/logo?v=abcdef01');
  });

  it('falls back to the source logo url while no copy is stored', () => {
    const logoSourceUrl = 'https://static.topcv.vn/company_logos/x.jpg';
    const base = {
      publicId: '01K50M2ABC12',
      logoFileObjectId: null,
      logoFile: null,
    };
    expect(buildCompanyLogoUrl({ ...base, logoSourceUrl })).toBe(logoSourceUrl);
    expect(
      buildCompanyLogoUrl({
        ...base,
        logoFileObjectId: 5n,
        logoFile: { sha256: null },
        logoSourceUrl,
      }),
    ).toBe(logoSourceUrl);
  });

  it('returns null without a logo file', () => {
    expect(
      buildCompanyLogoUrl({
        publicId: '01K50M2ABC12',
        logoFileObjectId: null,
        logoFile: null,
        logoSourceUrl: null,
      }),
    ).toBeNull();
  });

  it('returns null when the file has no hash', () => {
    expect(
      buildCompanyLogoUrl({
        publicId: '01K50M2ABC12',
        logoFileObjectId: 5n,
        logoFile: { sha256: null },
        logoSourceUrl: null,
      }),
    ).toBeNull();
  });

  it('uses a short hash as is', () => {
    expect(
      buildCompanyLogoUrl({
        publicId: '01K50M2ABC12',
        logoFileObjectId: 5n,
        logoFile: { sha256: 'abc' },
        logoSourceUrl: null,
      }),
    ).toBe('/api/public/companies/01K50M2ABC12/logo?v=abc');
  });
});
