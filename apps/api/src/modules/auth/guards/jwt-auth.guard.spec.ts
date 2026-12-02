import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

import { JwtAuthGuard } from './jwt-auth.guard';
import type { SessionAuthenticatorService } from '../services/session-authenticator.service';

const user = { id: 1n, sessionPublicId: 'Session00001' };

function setup(headers: Record<string, string | string[]>) {
  const request: Record<string, unknown> = {
    headers: { authorization: 'Bearer token', ...headers },
    cookies: {},
  };
  const authenticate = jest.fn(async (..._args: unknown[]) => ({ user }));
  const guard = new JwtAuthGuard({
    authenticateAccessToken: authenticate,
  } as unknown as SessionAuthenticatorService);
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard, context, request };
}

describe('JwtAuthGuard expected session', () => {
  it('allows callers that send no expected session', async () => {
    const { guard, context, request } = setup({});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBe(user);
  });

  it('allows a matching expected session', async () => {
    const { guard, context } = setup({
      'x-hiresense-expected-session': 'Session00001',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('rejects a different session with 409 AUTH_SESSION_CHANGED before the handler', async () => {
    const { guard, context, request } = setup({
      'x-hiresense-expected-session': 'Session00002',
    });
    const failure = await guard.canActivate(context).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect((failure as ConflictException).getResponse()).toMatchObject({
      code: 'AUTH_SESSION_CHANGED',
    });
    expect(request.user).toBeUndefined();
  });
});
