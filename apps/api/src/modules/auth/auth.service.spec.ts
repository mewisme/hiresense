import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { UsersRepository } from '../users/repositories/users.repository';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';

const noThrottle = {
  assertNotLocked: async () => undefined,
  recordFailure: async () => undefined,
  reset: async () => undefined,
};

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
      noThrottle as never,
    );

    const result = await service.register({
      email: user.email,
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
  const token = 'verification-token';
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const build = (
    options: {
      usable?: Array<{ id: bigint; userId: bigint } | null>;
      consumed?: number;
      activated?: number;
    } = {},
  ) => {
    const tx = {};
    const order: string[] = [];
    const usable = [
      ...(options.usable ?? [
        { id: 2n, userId: 1n },
        { id: 2n, userId: 1n },
      ]),
    ];
    const state = { committed: false, consumedInTx: false };
    const prisma = {
      user: { findUnique: async () => ({ publicId: 'user-public' }) },
      $transaction: jest.fn(async (callback: (client: object) => unknown) => {
        const snapshot = { ...state };
        try {
          const result = await callback(tx);
          state.committed = true;
          return result;
        } catch (error) {
          Object.assign(state, snapshot);
          throw error;
        }
      }),
    };
    const usersService = {
      lockById: jest.fn(async () => {
        order.push('lock-user');
        return true;
      }),
      activateVerified: jest.fn(async () => {
        order.push('activate');
        return { count: options.activated ?? 1 };
      }),
    };
    const authTokensRepository = {
      findUsable: jest.fn(async (..._args: unknown[]) => {
        order.push('find-token');
        return usable.length > 0 ? usable.shift()! : null;
      }),
      consume: jest.fn(async () => {
        order.push('consume');
        state.consumedInTx = true;
        return { count: options.consumed ?? 1 };
      }),
    };
    const passwordService = {
      hash: jest.fn(async () => {
        order.push('hash');
        return 'argon2-new';
      }),
    };
    const realtime = {
      emailVerified: jest.fn(async () => undefined),
      sessionRevoked: async () => undefined,
    };
    const service = new AuthService(
      prisma as never,
      usersService as never,
      {} as never,
      authTokensRepository as never,
      passwordService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      realtime as never,
      noThrottle as never,
    );
    return {
      service,
      tx,
      order,
      state,
      usersService,
      authTokensRepository,
      passwordService,
      realtime,
    };
  };

  it('hashes outside the transaction, locks the user before the token and sets the new password once', async () => {
    const ctx = build();
    await expect(
      ctx.service.verifyEmail(token, 'N3w-password-123'),
    ).resolves.toEqual({ verified: true });
    expect(ctx.passwordService.hash).toHaveBeenCalledWith('N3w-password-123');
    expect(ctx.order).toEqual([
      'find-token',
      'hash',
      'lock-user',
      'find-token',
      'consume',
      'activate',
    ]);
    expect(ctx.authTokensRepository.findUsable).toHaveBeenLastCalledWith(
      'EMAIL_VERIFICATION',
      tokenHash,
      expect.any(Date),
      ctx.tx,
    );
    expect(ctx.usersService.activateVerified).toHaveBeenCalledWith(
      1n,
      'argon2-new',
      ctx.tx,
    );
    expect(ctx.realtime.emailVerified).toHaveBeenCalledWith('user-public');
  });

  it.each([
    ['unknown or used token', { usable: [null] }],
    [
      'token lost after the user lock',
      { usable: [{ id: 2n, userId: 1n }, null] },
    ],
    ['lost consume race', { consumed: 0 }],
  ])('rejects %s without changing the password', async (_name, options) => {
    const ctx = build(options);
    await expect(
      ctx.service.verifyEmail(token, 'N3w-password-123'),
    ).rejects.toMatchObject({ status: 400 });
    expect(ctx.usersService.activateVerified).not.toHaveBeenCalled();
    expect(ctx.realtime.emailVerified).not.toHaveBeenCalled();
  });

  it('does not hash a password for a token that is not usable', async () => {
    const ctx = build({ usable: [null] });
    await expect(
      ctx.service.verifyEmail(token, 'N3w-password-123'),
    ).rejects.toMatchObject({ status: 400 });
    expect(ctx.passwordService.hash).not.toHaveBeenCalled();
  });

  it('rolls the token consumption back when the user is no longer pending', async () => {
    const ctx = build({ activated: 0 });
    await expect(
      ctx.service.verifyEmail(token, 'N3w-password-123'),
    ).rejects.toMatchObject({ status: 400 });
    expect(ctx.state.consumedInTx).toBe(false);
    expect(ctx.state.committed).toBe(false);
    expect(ctx.realtime.emailVerified).not.toHaveBeenCalled();
  });
});

describe('AuthService login fencing', () => {
  const build = (current: Record<string, unknown> | null) => {
    const initial = {
      id: 1n,
      publicId: 'user-public',
      email: 'qa@example.com',
      passwordHash: 'valid-verifier',
      status: 'ACTIVE',
      deletedAt: null,
      avatarUrl: null,
      userRoles: [{ role: { code: 'CANDIDATE' } }],
    };
    const sessionsRepository = {
      create: jest.fn(async () => ({
        id: 7n,
        publicId: 'session-public',
        expiresAt: new Date(Date.now() + 60_000),
      })),
      updateRefreshTokenHash: jest.fn(async () => undefined),
    };
    const usersService = Object.assign(new UsersService({} as never), {
      findByEmail: async () => initial,
      lockById: jest.fn(async () => true),
      recordLogin: jest.fn(async () => undefined),
      findByIdInTransaction: jest.fn(async () =>
        current === null ? null : { ...initial, ...current },
      ),
    });
    const service = new AuthService(
      { $transaction: async (fn: (tx: object) => unknown) => fn({}) } as never,
      usersService,
      sessionsRepository as never,
      {} as never,
      { verify: async () => true } as never,
      {
        getSessionExpiresAt: () => new Date(Date.now() + 1000),
        hashRefreshToken: () => 'hash',
        issueTokenPair: async () => ({
          accessToken: 'access',
          refreshToken: 'refresh',
        }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { issue: async () => undefined } as never,
      {} as never,
      noThrottle as never,
    );
    return { service, sessionsRepository, usersService };
  };
  const credentials = { email: 'qa@example.com', password: 'correct-password' };

  it('issues a session with its public id after re-reading the locked user', async () => {
    const ctx = build({});
    await expect(ctx.service.login(credentials, {})).resolves.toMatchObject({
      sessionId: 'session-public',
    });
    expect(ctx.usersService.lockById.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.sessionsRepository.create.mock.invocationCallOrder[0]!,
    );
  });

  it.each([
    ['disabled concurrently', { status: 'DISABLED' }, 'Account is not active'],
    [
      'deleted concurrently',
      { deletedAt: new Date() },
      'Invalid email or password',
    ],
    [
      'password changed concurrently',
      { passwordHash: 'other' },
      'Invalid email or password',
    ],
    ['removed concurrently', null, 'Invalid email or password'],
  ])(
    'creates no session when the account was %s',
    async (_n, current, message) => {
      const ctx = build(current);
      await expect(ctx.service.login(credentials, {})).rejects.toThrow(message);
      expect(ctx.sessionsRepository.create).not.toHaveBeenCalled();
    },
  );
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
      noThrottle as never,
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
    await expect(service.refresh('refresh-token')).rejects.toThrow(
      'Invalid or expired refresh token',
    );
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
        createdAt: new Date(now.getTime() - 60_000),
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
      isSessionPastAbsoluteLifetime: jest.fn(() => false),
      getSessionExpiresAt: jest.fn(() => nextExpiresAt),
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
      noThrottle as never,
    );

    await expect(service.refresh('refresh-current')).resolves.toEqual(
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
        lockById: async () => true,
        recordLogin: async () => undefined,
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
          getSessionExpiresAt: () => expiresAt,
          hashRefreshToken: () => 'hash',
          refreshTokenMatches: () => true,
          isSessionPastAbsoluteLifetime: () => false,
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
        noThrottle as never,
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
      expect(
        await service.me({
          id: user.id,
          sessionPublicId: session.publicId,
        } as never),
      ).toEqual({ user: expected, sessionId: session.publicId });
      expect((await service.refresh('refresh')).user).toEqual(expected);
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
      noThrottle as never,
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
    ['PENDING_VERIFICATION', 'Account is not active'],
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
});

describe('AuthService refresh conflicts', () => {
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: 7n,
    publicId: 'session-public',
    userId: 1n,
    refreshTokenHash: 'current-hash',
    revokedAt: null,
    createdAt: new Date(Date.now() - 120_000),
    lastUsedAt: null,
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
    pastAbsoluteLifetime?: boolean;
  }) => {
    const sessionsRepository = {
      findByPublicIdWithUser: jest.fn(async () => options.session),
      rotateRefreshToken: jest.fn(async () => options.rotated ?? true),
      revoke: jest.fn(async () => true),
    };
    const realtime = {
      emailVerified: async () => undefined,
      sessionRevoked: jest.fn(async () => undefined),
    };
    const tokenService = {
      verifyRefreshToken: jest.fn(async () => ({
        sub: 'user-public',
        sid: 'session-public',
      })),
      refreshTokenMatches: jest.fn(() => options.matches ?? true),
      isSessionPastAbsoluteLifetime: jest.fn(
        () => options.pastAbsoluteLifetime ?? false,
      ),
      getSessionExpiresAt: jest.fn(() => new Date(Date.now() + 1000)),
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
      realtime as never,
      noThrottle as never,
    );
    return { service, tokenService, sessionsRepository, realtime };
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
    await expect(service.refresh('stale')).rejects.toMatchObject(conflict);
    expect(tokenService.issueTokenPair).not.toHaveBeenCalled();
  });

  it('returns 409 when the compare-and-swap loses the race', async () => {
    const { service } = createService({ session: session(), rotated: false });
    await expect(service.refresh('current')).rejects.toMatchObject(conflict);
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
    await expect(service.refresh('stale')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('keeps 401 for an inactive user even with a stale hash', async () => {
    const { service } = createService({
      session: session({
        user: { publicId: 'user-public', status: 'DISABLED', userRoles: [] },
      }),
      matches: false,
    });
    await expect(service.refresh('stale')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('revokes the session when a rotated-out token is replayed after the grace window', async () => {
    const { service, sessionsRepository, realtime, tokenService } =
      createService({
        session: session({ lastUsedAt: new Date(Date.now() - 120_000) }),
        matches: false,
      });
    await expect(service.refresh('stale')).rejects.toMatchObject({
      status: 401,
    });
    expect(sessionsRepository.revoke).toHaveBeenCalledWith(7n, 1n);
    expect(realtime.sessionRevoked).toHaveBeenCalledWith('session-public');
    expect(tokenService.issueTokenPair).not.toHaveBeenCalled();
  });

  it('keeps the 409 and the session for a stale token inside the grace window', async () => {
    const { service, sessionsRepository } = createService({
      session: session({ lastUsedAt: new Date(Date.now() - 5_000) }),
      matches: false,
    });
    await expect(service.refresh('stale')).rejects.toMatchObject(conflict);
    expect(sessionsRepository.revoke).not.toHaveBeenCalled();
  });

  it('rejects a session past its absolute lifetime even with the current token', async () => {
    const { service, tokenService, sessionsRepository } = createService({
      session: session(),
      pastAbsoluteLifetime: true,
    });
    await expect(service.refresh('current')).rejects.toMatchObject({
      status: 401,
    });
    expect(tokenService.issueTokenPair).not.toHaveBeenCalled();
    expect(sessionsRepository.rotateRefreshToken).not.toHaveBeenCalled();
  });

  it('bounds the rotated expiry by the absolute lifetime of the session', async () => {
    const created = session();
    const { service, tokenService } = createService({ session: created });
    await service.refresh('current');
    expect(tokenService.getSessionExpiresAt).toHaveBeenCalledWith(
      created.createdAt,
      expect.any(Date),
    );
  });
});
