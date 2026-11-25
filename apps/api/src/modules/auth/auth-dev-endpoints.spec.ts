import { afterEach, describe, expect, it } from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { appConfig } from '../../config/app.config';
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
  it.each([undefined, 'false'])(
    'keeps account shortcuts in production with %s',
    (value) => {
      process.env.NODE_ENV = 'production';
      if (value === undefined) delete process.env.API_DISABLE_DEV_ENDPOINTS;
      else process.env.API_DISABLE_DEV_ENDPOINTS = value;

      expect(controller().getDevAccounts()).toContainEqual(
        expect.objectContaining({
          email: 'candidate@hiresense.life',
          role: 'CANDIDATE',
        }),
      );
    },
  );

  it.each(['development', 'production'])(
    'disables account shortcuts in %s when requested',
    (mode) => {
      process.env.NODE_ENV = mode;
      process.env.API_DISABLE_DEV_ENDPOINTS = 'true';

      expect(() => controller().getDevAccounts()).toThrow(
        UnauthorizedException,
      );
    },
  );
});
