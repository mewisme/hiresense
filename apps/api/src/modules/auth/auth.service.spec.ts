import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { UsersRepository } from '../users/repositories/users.repository';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';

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
      user: { findUnique: async () => ({ publicId: 'user-public' }) },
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
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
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
    const email = emailService.send.mock.calls[0]![0] as {
      subject: string;
      text: string;
      html: string;
    };
    const verificationUrl =
      /https:\/\/hiresense\.life\/verify-email\?token=\S+/.exec(
        email.text,
      )?.[0];
    expect(verificationUrl).toBeTruthy();
    expect(email.html).toContain(`href="${verificationUrl}"`);
    expect(email.subject).toBe('Xác minh email HireSense');
    const rawToken = new URL(verificationUrl!).searchParams.get('token');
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
      user: { findUnique: async () => ({ publicId: 'user-public' }) },
      $transaction: jest.fn(async (callback: (client: object) => unknown) =>
        callback(tx),
      ),
    };
    const usersService = {
      markEmailVerified: jest.fn(async () => ({ count: 1 })),
    };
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
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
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

  it.each(['DISABLED', 'DELETED'])(
    'rejects a usable token without activating a %s user or committing consumption',
    async (status) => {
      const user = {
        id: 1n,
        status,
        emailVerifiedAt: null,
        passwordHash: 'valid-verifier',
      };
      let consumed = false;
      const updateMany = jest.fn(
        async (input: { where: { id: bigint; status: string } }) => ({
          count:
            input.where.id === user.id && input.where.status === user.status
              ? 1
              : 0,
        }),
      );
      const tx = {
        user: { updateMany },
      } as unknown as Prisma.TransactionClient;
      const prisma = {
        user: { findUnique: async () => ({ publicId: 'user-public' }) },
        $transaction: jest.fn(
          async (callback: (client: Prisma.TransactionClient) => unknown) => {
            const previousConsumed = consumed;
            try {
              return await callback(tx);
            } catch (error) {
              consumed = previousConsumed;
              throw error;
            }
          },
        ),
      };
      const usersService = new UsersService(
        new UsersRepository({} as PrismaService),
      );
      jest.spyOn(usersService, 'findByEmail').mockResolvedValue(user as never);
      const authTokensRepository = {
        findUsable: jest.fn(async () => ({ id: 2n, userId: user.id })),
        consume: jest.fn(async () => {
          consumed = true;
          return { count: 1 };
        }),
      };
      const service = new AuthService(
        prisma as never,
        usersService,
        {} as never,
        authTokensRepository as never,
        { verify: async () => true } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { issue: async () => undefined } as never,
        {
          emailVerified: async () => undefined,
          sessionRevoked: async () => undefined,
        } as never,
      );

      await expect(service.verifyEmail('usable-token')).rejects.toThrow(
        'Email verification token is invalid or expired',
      );
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: user.id, status: 'PENDING_VERIFICATION' },
        data: { status: 'ACTIVE', emailVerifiedAt: expect.any(Date) },
      });
      expect(consumed).toBe(false);
      expect(user.status).toBe(status);
      await expect(
        service.login({ email: 'user@example.com', password: 'password' }, {}),
      ).rejects.toThrow('Account is not active');
    },
  );

  it('activates a pending user only after consuming its token in the same transaction', async () => {
    const tx = {};
    const usersService = {
      markEmailVerified: jest.fn(async () => ({ count: 1 })),
    };
    const authTokensRepository = {
      findUsable: jest.fn(async () => ({ id: 2n, userId: 1n })),
      consume: jest.fn(async () => ({ count: 1 })),
    };
    const service = new AuthService(
      {
        user: { findUnique: async () => ({ publicId: 'user-public' }) },
        $transaction: async (callback: (client: object) => unknown) =>
          callback(tx),
      } as never,
      usersService as never,
      {} as never,
      authTokensRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
    );
    await expect(service.verifyEmail('usable-token')).resolves.toEqual({
      verified: true,
    });
    expect(authTokensRepository.consume).toHaveBeenCalledWith(
      2n,
      expect.any(Date),
      tx,
    );
    expect(usersService.markEmailVerified).toHaveBeenCalledWith(1n, tx);
    expect(
      authTokensRepository.consume.mock.invocationCallOrder[0],
    ).toBeLessThan(usersService.markEmailVerified.mock.invocationCallOrder[0]!);
  });

  it('preserves consumed-token idempotence without changing a verified disabled account', async () => {
    const usersService = {
      markEmailVerified: jest.fn(async () => ({ count: 1 })),
    };
    const authTokensRepository = {
      findUsable: jest.fn(async () => null),
      findByHash: jest.fn(async () => ({
        consumedAt: new Date(),
        user: { status: 'DISABLED', emailVerifiedAt: new Date() },
      })),
      consume: jest.fn(),
    };
    const service = new AuthService(
      {
        user: { findUnique: async () => ({ publicId: 'user-public' }) },
        $transaction: async (callback: (client: object) => unknown) =>
          callback({}),
      } as never,
      usersService as never,
      {} as never,
      authTokensRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
    );
    await expect(service.verifyEmail('consumed-token')).resolves.toEqual({
      verified: true,
    });
    expect(usersService.markEmailVerified).not.toHaveBeenCalled();
    expect(authTokensRepository.consume).not.toHaveBeenCalled();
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
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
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
      new UsersService({} as never),
      sessionsRepository as never,
      {} as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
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

describe('AuthService workspace identity', () => {
  it.each([
    [['ADMIN'], ['candidate', 'recruiter', 'admin']],
    [['RECRUITER'], ['candidate', 'recruiter']],
    [
      ['CANDIDATE', 'RECRUITER'],
      ['candidate', 'recruiter'],
    ],
  ])(
    'keeps login/me/refresh capabilities identical for assigned %j',
    async (roles, workspaces) => {
      const user = {
        id: 1n,
        publicId: 'user-public',
        email: 'qa@example.com',
        passwordHash: 'hash',
        status: 'ACTIVE',
        avatarUrl: null,
        userRoles: roles.map((code) => ({ role: { code } })),
      };
      const expiresAt = new Date(Date.now() + 60_000);
      const session = {
        id: 7n,
        publicId: 'session-public',
        expiresAt,
        user,
        revokedAt: null,
        refreshTokenHash: 'hash',
      };
      const usersService = new UsersService({
        findById: async () => user,
        findByEmail: async () => user,
      } as never);
      const service = new AuthService(
        {
          user: { findUnique: async () => ({ publicId: 'user-public' }) },
          $transaction: async (fn: (tx: object) => unknown) => fn({}),
        } as never,
        usersService,
        {
          create: async () => session,
          updateRefreshTokenHash: async () => undefined,
          findByPublicIdWithUser: async () => session,
          rotateRefreshToken: async () => true,
        } as never,
        {} as never,
        { verify: async () => true } as never,
        {
          getRefreshExpiresAt: () => expiresAt,
          hashRefreshToken: () => 'hash',
          refreshTokenMatches: () => true,
          verifyRefreshToken: async () => ({
            sub: user.publicId,
            sid: session.publicId,
          }),
          issueTokenPair: async () => ({
            accessToken: 'access',
            refreshToken: 'refresh',
          }),
        } as never,
        {} as never,
        {} as never,
        {} as never,
        { issue: async () => undefined } as never,
        {
          emailVerified: async () => undefined,
          sessionRevoked: async () => undefined,
        } as never,
      );
      const expected = {
        id: user.publicId,
        email: user.email,
        avatarUrl: null,
        roles,
        workspaces,
      };
      expect(
        (await service.login({ email: user.email, password: 'password' }, {}))
          .user,
      ).toEqual(expected);
      expect(await service.me({ id: user.id } as never)).toEqual(expected);
      expect((await service.refresh({ refreshToken: 'refresh' })).user).toEqual(
        expected,
      );
      expect(user.userRoles.map(({ role }) => role.code)).toEqual(roles);
    },
  );
});

describe('AuthService login account states', () => {
  const verifier = {
    verify: jest.fn(
      async (hash: string, password: string) =>
        hash === 'valid-verifier' && password === 'correct-password',
    ),
  };
  const createService = (status: string) => {
    const user = {
      id: 1n,
      publicId: 'user-public',
      email: 'qa@example.com',
      passwordHash: 'valid-verifier',
      status,
      avatarUrl: null,
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    };
    return new AuthService(
      {} as never,
      { findByEmail: async () => user } as never,
      {} as never,
      {} as never,
      verifier as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
    );
  };

  it.each(['ACTIVE', 'PENDING_VERIFICATION', 'DISABLED', 'DELETED'])(
    'returns the same credential error for a wrong password on a %s account',
    async (status) => {
      await expect(
        createService(status).login(
          { email: 'qa@example.com', password: 'wrong-password' },
          {},
        ),
      ).rejects.toMatchObject({
        status: 401,
        message: 'Invalid email or password',
      });
    },
  );

  it.each([
    ['PENDING_VERIFICATION', 'Verify your email before signing in'],
    ['DISABLED', 'Account is not active'],
    ['DELETED', 'Account is not active'],
  ])(
    'keeps the actionable %s message for the correct password',
    async (status, message) => {
      await expect(
        createService(status).login(
          { email: 'qa@example.com', password: 'correct-password' },
          {},
        ),
      ).rejects.toThrow(message);
    },
  );

  it('tags unverified logins with a machine-readable code', async () => {
    await expect(
      createService('PENDING_VERIFICATION').login(
        { email: 'qa@example.com', password: 'correct-password' },
        {},
      ),
    ).rejects.toMatchObject({
      response: { code: 'EMAIL_NOT_VERIFIED' },
    });
  });
});

describe('AuthService refresh conflicts', () => {
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: 7n,
    publicId: 'session-public',
    refreshTokenHash: 'current-hash',
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      publicId: 'user-public',
      email: 'candidate@example.com',
      status: 'ACTIVE',
      avatarUrl: null,
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    },
    ...overrides,
  });
  const createService = (options: {
    session: Record<string, unknown> | null;
    matches?: boolean;
    rotated?: boolean;
  }) => {
    const sessionsRepository = {
      findByPublicIdWithUser: jest.fn(async () => options.session),
      rotateRefreshToken: jest.fn(async () => options.rotated ?? true),
    };
    const tokenService = {
      verifyRefreshToken: jest.fn(async () => ({
        sub: 'user-public',
        sid: 'session-public',
      })),
      refreshTokenMatches: jest.fn(() => options.matches ?? true),
      getRefreshExpiresAt: jest.fn(() => new Date(Date.now() + 1000)),
      issueTokenPair: jest.fn(async () => ({
        accessToken: 'access-next',
        refreshToken: 'refresh-next',
      })),
      hashRefreshToken: jest.fn(() => 'next-hash'),
    };
    const service = new AuthService(
      {} as never,
      new UsersService({} as never),
      sessionsRepository as never,
      {} as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {
        emailVerified: async () => undefined,
        sessionRevoked: async () => undefined,
      } as never,
    );
    return { service, tokenService };
  };
  const conflict = {
    status: 409,
    response: {
      code: 'AUTH_REFRESH_CONFLICT',
      message: 'Refresh token has already been used',
    },
  };

  it('returns 409 when the presented token is no longer the current hash', async () => {
    const { service, tokenService } = createService({
      session: session(),
      matches: false,
    });
    await expect(
      service.refresh({ refreshToken: 'stale' }),
    ).rejects.toMatchObject(conflict);
    expect(tokenService.issueTokenPair).not.toHaveBeenCalled();
  });

  it('returns 409 when the compare-and-swap loses the race', async () => {
    const { service } = createService({ session: session(), rotated: false });
    await expect(
      service.refresh({ refreshToken: 'current' }),
    ).rejects.toMatchObject(conflict);
  });

  it.each([
    ['missing', null],
    ['revoked', session({ revokedAt: new Date() })],
    ['expired', session({ expiresAt: new Date(Date.now() - 1) })],
    [
      'mismatched subject',
      session({
        user: { publicId: 'someone-else', status: 'ACTIVE', userRoles: [] },
      }),
    ],
  ])('keeps 401 for a %s session', async (_name, current) => {
    const { service } = createService({ session: current, matches: false });
    await expect(
      service.refresh({ refreshToken: 'stale' }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('keeps 401 for an inactive user even with a stale hash', async () => {
    const { service } = createService({
      session: session({
        user: { publicId: 'user-public', status: 'DISABLED', userRoles: [] },
      }),
      matches: false,
    });
    await expect(
      service.refresh({ refreshToken: 'stale' }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
