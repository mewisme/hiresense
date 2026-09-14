import { describe, expect, it } from '@jest/globals';
import { resolveAuthConfig, validateJwtSecret } from './auth.config';

const ACCESS_SECRET = 'access-secret-0123456789abcdef-0123456789';
const REFRESH_SECRET = 'refresh-secret-0123456789abcdef-0123456789';

describe('authConfig', () => {
  it('accepts distinct secrets with at least 32 bytes', () => {
    expect(
      resolveAuthConfig({
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: REFRESH_SECRET,
      }),
    ).toEqual({
      auth: {
        accessTokenSecret: ACCESS_SECRET,
        refreshTokenSecret: REFRESH_SECRET,
        accessTokenTtl: '15m',
        refreshTokenTtl: '365d',
      },
    });
  });

  it('keeps the production refresh default bounded', () => {
    expect(
      resolveAuthConfig({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: REFRESH_SECRET,
      }).auth.refreshTokenTtl,
    ).toBe('30d');
  });

  it.each([undefined, '', 'short', 'change-me'])(
    'rejects invalid JWT secrets',
    (value) => {
      expect(() => validateJwtSecret(value, 'JWT_ACCESS_SECRET')).toThrow();
    },
  );

  it('rejects identical access and refresh secrets', () => {
    expect(() =>
      resolveAuthConfig({
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: ACCESS_SECRET,
      }),
    ).toThrow('JWT access and refresh secrets must be different');
  });
});
