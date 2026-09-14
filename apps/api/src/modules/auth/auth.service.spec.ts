import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { AuthService } from './auth.service';

describe('AuthService registration', () => {
  it('creates a pending candidate and stores only the verification token hash', async () => {
    const tx = {};
    const user = {
      id: 1n,
      publicId: 'user-public',
      email: 'candidate@example.com',
      passwordHash: 'hash',
      status: 'PENDING_VERIFICATION',
      emailVerifiedAt: null,
      avatarFileObjectId: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: object) => unknown) =>
        callback(tx),
      ),
    };
    const usersService = {
      findByEmail: jest.fn(async () => null as typeof user | null),
      createIdentity: jest.fn(async () => user),
    };
    const sessionsRepository = {};
    const authTokensRepository = {
      invalidate: jest.fn(async () => ({ count: 0 })),
      create: jest.fn(async () => ({})),
    };
    const passwordService = { hash: jest.fn(async () => 'hash') };
    const tokenService = {};
    const emailService = { send: jest.fn(async () => undefined) };
    const limiter = { allow: jest.fn(async () => true) };
    const configService = {
      getOrThrow: jest.fn((key: string) => {
        if (key === 'email.verificationTtlHours') return 24;
        if (key === 'email.publicWebUrl') return 'https://hiresense.life';
        throw new Error(`Unexpected config key: ${key}`);
      }),
    };
    const service = new AuthService(
      prisma as never,
      usersService as never,
      sessionsRepository as never,
      authTokensRepository as never,
      passwordService as never,
      tokenService as never,
      emailService as never,
      limiter as never,
      configService as never,
    );

    const result = await service.register({
      email: user.email,
      password: 'Password123!',
    });

    expect(usersService.createIdentity).toHaveBeenCalledWith(
      {
        email: user.email,
        passwordHash: 'hash',
        roleCode: 'CANDIDATE',
        status: 'PENDING_VERIFICATION',
      },
      tx,
    );
    expect(limiter.allow).toHaveBeenCalledWith(user.email, undefined);
    expect(result).toEqual({
      email: user.email,
      verificationRequired: true,
      emailSent: true,
    });
    expect(emailService.send).toHaveBeenCalledTimes(1);
    const email = emailService.send.mock.calls[0]![0] as { text: string };
    const rawToken = new URL(
      email.text.replace('Verify your HireSense email: ', ''),
    ).searchParams.get('token');
    expect(rawToken).toBeTruthy();
    expect(authTokensRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: user.id,
        tokenType: 'EMAIL_VERIFICATION',
        tokenHash: createHash('sha256').update(rawToken!).digest('hex'),
      }),
      tx,
    );

    prisma.$transaction.mockClear();
    authTokensRepository.invalidate.mockClear();
    emailService.send.mockClear();
    usersService.findByEmail.mockResolvedValue(user);
    limiter.allow.mockResolvedValue(false);
    await expect(
      service.resendVerification(user.email, '127.0.0.1'),
    ).resolves.toEqual({ sent: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(authTokensRepository.invalidate).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });
});

describe('AuthService email verification', () => {
  it('treats a concurrent verification that already completed as success', async () => {
    const tx = {};
    const token = 'verification-token';
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const user = { id: 1n, emailVerifiedAt: new Date() };
    const authToken = {
      id: 2n,
      userId: user.id,
      tokenHash,
      consumedAt: null,
      user,
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: object) => unknown) =>
        callback(tx),
      ),
    };
    const usersService = { markEmailVerified: jest.fn(async () => undefined) };
    const authTokensRepository = {
      findUsable: jest.fn(async () => authToken),
      consume: jest.fn(async () => ({ count: 0 })),
      findByHash: jest.fn(async () => ({
        ...authToken,
        consumedAt: new Date(),
      })),
    };
    const service = new AuthService(
      prisma as never,
      usersService as never,
      {} as never,
      authTokensRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.verifyEmail(token)).resolves.toEqual({
      verified: true,
    });
    expect(authTokensRepository.findByHash).toHaveBeenCalledWith(
      'EMAIL_VERIFICATION',
      tokenHash,
      tx,
    );
    expect(usersService.markEmailVerified).not.toHaveBeenCalled();
  });
});

describe('AuthService logout', () => {
  it('revokes the current session and prevents refresh reuse', async () => {
    const sessionsRepository = {
      revoke: jest.fn(async () => undefined),
      findByPublicIdWithUser: jest.fn(async () => ({
        id: 7n,
        publicId: 'session-public',
        refreshTokenHash: 'refresh-hash',
        revokedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        user: {
          publicId: 'user-public',
          status: 'ACTIVE',
          userRoles: [],
          avatarUrl: null,
        },
      })),
    };
    const tokenService = {
      verifyRefreshToken: jest.fn(async () => ({
        sub: 'user-public',
        sid: 'session-public',
      })),
    };
    const service = new AuthService(
      {} as never,
      {} as never,
      sessionsRepository as never,
      {} as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const user = {
      id: 1n,
      publicId: 'user-public',
      sessionId: 7n,
      sessionPublicId: 'session-public',
      email: 'candidate@example.com',
      roles: ['CANDIDATE'] as const,
    };

    await service.logout(user);

    expect(sessionsRepository.revoke).toHaveBeenCalledWith(7n, 1n);
    await expect(
      service.refresh({ refreshToken: 'refresh-token' }),
    ).rejects.toThrow('Invalid or expired refresh token');
  });
});

describe('AuthService refresh', () => {
  it('rotates the refresh token and extends the session expiry', async () => {
    const now = new Date();
    const nextExpiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    const sessionsRepository = {
      findByPublicIdWithUser: jest.fn(async () => ({
        id: 7n,
        publicId: 'session-public',
        refreshTokenHash: 'current-hash',
        revokedAt: null,
        expiresAt: new Date(now.getTime() + 60_000),
        user: {
          publicId: 'user-public',
          email: 'candidate@example.com',
          status: 'ACTIVE',
          avatarUrl: null,
          userRoles: [{ role: { code: 'CANDIDATE' } }],
        },
      })),
      rotateRefreshToken: jest.fn(async () => true),
    };
    const tokenService = {
      verifyRefreshToken: jest.fn(async () => ({
        sub: 'user-public',
        sid: 'session-public',
      })),
      refreshTokenMatches: jest.fn(() => true),
      getRefreshExpiresAt: jest.fn(() => nextExpiresAt),
      issueTokenPair: jest.fn(async () => ({
        accessToken: 'access-next',
        refreshToken: 'refresh-next',
        accessTokenExpiresIn: 900,
        refreshTokenExpiresIn: 365 * 24 * 60 * 60,
      })),
      hashRefreshToken: jest.fn(() => 'next-hash'),
    };
    const service = new AuthService(
      {} as never,
      {} as never,
      sessionsRepository as never,
      {} as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.refresh({ refreshToken: 'refresh-current' }),
    ).resolves.toEqual(
      expect.objectContaining({
        accessToken: 'access-next',
        refreshToken: 'refresh-next',
      }),
    );
    expect(tokenService.issueTokenPair).toHaveBeenCalledWith(
      'user-public',
      'session-public',
      nextExpiresAt,
    );
    expect(sessionsRepository.rotateRefreshToken).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 7n,
        expectedCurrentHash: 'current-hash',
        nextHash: 'next-hash',
        expiresAt: nextExpiresAt,
      }),
    );
  });
});
