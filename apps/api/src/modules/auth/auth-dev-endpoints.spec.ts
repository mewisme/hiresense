import { afterEach, describe, expect, it } from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { appConfig, isLocalEnvironment } from '../../config/app.config';
import { isSecureCookies } from './utils/session-cookie.util';
import { AuthController } from './auth.controller';
import type { AuthService } from './auth.service';

const originalEnvironment = process.env.NODE_ENV;
const originalDisabled = process.env.API_DISABLE_DEV_ENDPOINTS;

afterEach(() => {
  if (originalEnvironment === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalEnvironment;
  if (originalDisabled === undefined)
    delete process.env.API_DISABLE_DEV_ENDPOINTS;
  else process.env.API_DISABLE_DEV_ENDPOINTS = originalDisabled;
});

function controller() {
  return new AuthController({} as AuthService, new ConfigService(appConfig()));
}

describe('development account endpoint policy', () => {
  it.each(['production', 'staging', 'Production', 'prod', '', undefined])(
    'disables account shortcuts for NODE_ENV=%s whatever the flag says',
    (mode) => {
      for (const flag of [undefined, 'false']) {
        if (mode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = mode;
        if (flag === undefined) delete process.env.API_DISABLE_DEV_ENDPOINTS;
        else process.env.API_DISABLE_DEV_ENDPOINTS = flag;

        expect(() => controller().getDevAccounts()).toThrow(
          UnauthorizedException,
        );
      }
    },
  );

  it.each(['development', 'test', ' Development '])(
    'keeps account shortcuts for NODE_ENV=%s unless disabled',
    (mode) => {
      process.env.NODE_ENV = mode;
      delete process.env.API_DISABLE_DEV_ENDPOINTS;

      expect(controller().getDevAccounts()).toContainEqual(
        expect.objectContaining({
          email: 'candidate@hiresense.life',
          role: 'CANDIDATE',
        }),
      );
      process.env.API_DISABLE_DEV_ENDPOINTS = 'true';
      expect(() => controller().getDevAccounts()).toThrow(
        UnauthorizedException,
      );
    },
  );
});

describe('isLocalEnvironment', () => {
  it.each([
    ['development', true],
    ['test', true],
    ['production', false],
    ['staging', false],
    ['', false],
    [undefined, false],
  ])('NODE_ENV=%s -> %s', (mode, expected) => {
    expect(isLocalEnvironment({ NODE_ENV: mode } as NodeJS.ProcessEnv)).toBe(
      expected,
    );
  });

  it('drives the secure-cookie and rate-limiter policy', () => {
    expect(appConfig().app.isLocal).toBe(isLocalEnvironment(process.env));
    process.env.NODE_ENV = 'staging';
    expect(appConfig().app.isLocal).toBe(false);
    expect(isSecureCookies()).toBe(true);
    process.env.NODE_ENV = 'development';
    expect(isSecureCookies()).toBe(false);
  });
});
