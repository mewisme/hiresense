import { UnauthorizedException } from '@nestjs/common';
import { SessionAuthenticatorService } from './session-authenticator.service';

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: 5n,
    publicId: 'session-pub1',
    revokedAt: null,
    createdAt: new Date(Date.now() - 60_000),
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: 1n,
      publicId: 'user-pub-001',
      email: 'a@example.com',
      status: 'ACTIVE',
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    },
    ...overrides,
  };
}

function build(found: unknown) {
  const tokens = {
    verifyAccessToken: jest.fn(async () => ({
      sub: 'user-pub-001',
      sid: 'session-pub1',
      exp: Math.floor(Date.now() / 1000) + 600,
    })),
    isSessionPastAbsoluteLifetime: (createdAt: Date, now: Date) =>
      now.getTime() - createdAt.getTime() >= MAX_AGE_MS,
  };
  const sessions = { findByPublicIdWithUser: jest.fn(async () => found) };
  return new SessionAuthenticatorService(tokens as never, sessions as never);
}

describe('SessionAuthenticatorService', () => {
  it('returns the live user with access/session expiry', async () => {
    const result = await build(session()).authenticateAccessToken('t');
    expect(result.user).toMatchObject({
      publicId: 'user-pub-001',
      sessionPublicId: 'session-pub1',
      roles: ['CANDIDATE'],
    });
    expect(result.accessExpiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it.each([
    ['missing', null],
    ['revoked', session({ revokedAt: new Date() })],
    ['expired', session({ expiresAt: new Date(Date.now() - 1) })],
    [
      'past its absolute lifetime',
      session({
        createdAt: new Date(Date.now() - MAX_AGE_MS - 1000),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ],
  ])('rejects a %s session', async (_label, found) => {
    await expect(
      build(found).authenticateSession('session-pub1', 'user-pub-001'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a session owned by someone else and inactive accounts', async () => {
    await expect(
      build(session()).authenticateSession('session-pub1', 'someone-else1'),
    ).rejects.toThrow('Session is no longer active');
    const disabled = session();
    (disabled.user as { status: string }).status = 'DISABLED';
    await expect(
      build(disabled).authenticateSession('session-pub1', 'user-pub-001'),
    ).rejects.toThrow('Account is not active');
  });
});
