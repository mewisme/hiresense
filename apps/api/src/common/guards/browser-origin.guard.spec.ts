import { describe, expect, it } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BrowserOriginGuard } from './browser-origin.guard';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from '../../modules/auth/utils/session-cookie.util';

function createGuard(
  allowedOrigins: string[] = [
    'http://localhost:3000',
    'https://hiresense.life',
  ],
): BrowserOriginGuard {
  const config = {
    get: (key: string) => {
      if (key === 'cors.allowedOrigins') return allowedOrigins;
      return undefined;
    },
  } as unknown as ConfigService;
  return new BrowserOriginGuard(config);
}

function createMockContext(
  method: string,
  headers: Record<string, string | undefined>,
): ExecutionContext {
  const req = {
    method,
    headers,
  };
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('BrowserOriginGuard', () => {
  const guard = createGuard();

  it('allows safe methods without origin header', () => {
    expect(guard.canActivate(createMockContext('GET', {}))).toBe(true);
    expect(guard.canActivate(createMockContext('HEAD', {}))).toBe(true);
    expect(guard.canActivate(createMockContext('OPTIONS', {}))).toBe(true);
  });

  it('allows safe methods even with cookies or foreign origin', () => {
    expect(
      guard.canActivate(
        createMockContext('GET', {
          cookie: `${ACCESS_COOKIE}=token123`,
          origin: 'https://evil.com',
        }),
      ),
    ).toBe(true);
  });

  it('allows mutation requests with an allowed origin', () => {
    expect(
      guard.canActivate(
        createMockContext('POST', {
          origin: 'http://localhost:3000',
        }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        createMockContext('PUT', {
          origin: 'https://hiresense.life',
        }),
      ),
    ).toBe(true);
  });

  it('rejects mutation requests with Sec-Fetch-Site: cross-site', () => {
    expect(() =>
      guard.canActivate(
        createMockContext('POST', {
          origin: 'https://hiresense.life',
          'sec-fetch-site': 'cross-site',
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects mutation requests with origin: null', () => {
    expect(() =>
      guard.canActivate(
        createMockContext('POST', {
          origin: 'null',
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects mutation requests with a foreign origin', () => {
    expect(() =>
      guard.canActivate(
        createMockContext('POST', {
          origin: 'https://attacker.site',
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects mutation requests containing session cookies but missing origin header', () => {
    expect(() =>
      guard.canActivate(
        createMockContext('POST', {
          cookie: `${ACCESS_COOKIE}=valid-access-token`,
        }),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        createMockContext('DELETE', {
          cookie: `${REFRESH_COOKIE}=valid-refresh-token`,
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows server-to-server mutation requests without cookies and without origin header', () => {
    expect(
      guard.canActivate(
        createMockContext('POST', {
          authorization: 'Bearer non-browser-token',
        }),
      ),
    ).toBe(true);
  });
});
