import { createHash } from 'node:crypto';
import { describe, expect, it, jest } from '@jest/globals';
import { AuthService } from './auth.service';
import { LoginThrottledException } from './services/login-throttle.service';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const activeUser = {
  id: 1n,
  publicId: 'user-public',
  email: 'qa@example.com',
  passwordHash: 'old-hash',
  status: 'ACTIVE',
  deletedAt: null,
  emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
  notificationLocale: 'en',
  avatarUrl: null,
  userRoles: [{ role: { code: 'CANDIDATE' } }],
};

type User = typeof activeUser;

function build(
  options: {
    user?: Partial<User> | null;
    allowed?: boolean;
    usable?: Array<{
      id: bigint;
      userId: bigint;
      user: { publicId: string };
    } | null>;
    consumed?: number;
    updated?: number;
    verify?: boolean;
    sendFails?: boolean;
    throttleLocked?: boolean;
  } = {},
) {
  const tx = { marker: 'tx' };
  const user =
    options.user === null ? null : { ...activeUser, ...options.user };
  const usable = [
    ...(options.usable ?? [
      { id: 9n, userId: 1n, user: { publicId: 'user-public' } },
      { id: 9n, userId: 1n, user: { publicId: 'user-public' } },
    ]),
  ];
  const prisma = {
    $transaction: jest.fn(async (callback: (client: object) => unknown) =>
      callback(tx),
    ),
  };
  const usersService = {
    findByEmail: jest.fn(async () => user),
    findById: jest.fn(async () => user),
    lockById: jest.fn(async () => true),
    findByIdInTransaction: jest.fn(async () => user),
    setPasswordForActive: jest.fn(async () => ({
      count: options.updated ?? 1,
    })),
  };
  const sessionsRepository = {
    revokeAllForUser: jest.fn(async () => ['s-other-1', 's-other-2']),
  };
  const authTokensRepository = {
    findUsable: jest.fn(async (..._args: unknown[]) =>
      usable.length > 0 ? usable.shift()! : null,
    ),
    consume: jest.fn(async () => ({ count: options.consumed ?? 1 })),
    invalidate: jest.fn(async () => ({ count: 0 })),
    create: jest.fn(async (..._args: unknown[]) => ({})),
  };
  const passwordService = {
    hash: jest.fn(async () => 'new-hash'),
    verify: jest.fn(async () => options.verify ?? true),
    verifyAgainstDummy: jest.fn(async () => false as const),
  };
  const emailService = {
    send: jest.fn(async (..._args: unknown[]) => {
      if (options.sendFails) throw new Error('provider down');
    }),
  };
  const limiter = {
    allow: jest.fn(async (..._args: unknown[]) => options.allowed ?? true),
  };
  const realtime = {
    emailVerified: jest.fn(async () => undefined),
    sessionRevoked: jest.fn(async (_id: string) => undefined),
    userChanged: jest.fn(async (..._args: unknown[]) => undefined),
  };
  const throttle = {
    assertNotLocked: jest.fn(async (_key: string) => {
      if (options.throttleLocked) throw new LoginThrottledException(60);
    }),
    recordFailure: jest.fn(async (_key: string) => undefined),
    reset: jest.fn(async (_key: string) => undefined),
  };
  const config = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'email.publicWebUrl') return 'https://hiresense.life';
      if (key === 'email.verificationTtlHours') return 24;
      throw new Error(`Unexpected config key: ${key}`);
    }),
  };
  const service = new AuthService(
    prisma as never,
    usersService as never,
    sessionsRepository as never,
    authTokensRepository as never,
    passwordService as never,
    {} as never,
    emailService as never,
    limiter as never,
    config as never,
    { issue: async () => undefined } as never,
    realtime as never,
    throttle as never,
  );
  return {
    service,
    tx,
    usersService,
    sessionsRepository,
    authTokensRepository,
    passwordService,
    emailService,
    limiter,
    realtime,
    throttle,
    prisma,
  };
}

describe('AuthService forgotPassword', () => {
  it('stores only the hash of a fresh token and mails the reset link', async () => {
    const ctx = build();
    await expect(
      ctx.service.forgotPassword('qa@example.com', '203.0.113.1'),
    ).resolves.toEqual({ sent: true });

    expect(ctx.limiter.allow).toHaveBeenCalledWith(
      'qa@example.com',
      '203.0.113.1',
      'password-reset',
    );
    expect(ctx.emailService.send).toHaveBeenCalledTimes(1);
    const email = ctx.emailService.send.mock.calls[0]![0] as {
      to: string;
      text: string;
      subject: string;
    };
    const url = /https:\/\/hiresense\.life\/reset-password\?token=\S+/.exec(
      email.text,
    )?.[0];
    expect(url).toBeTruthy();
    expect(email.to).toBe('qa@example.com');
    const rawToken = new URL(url!).searchParams.get('token')!;
    expect(ctx.authTokensRepository.invalidate).toHaveBeenCalledWith(
      1n,
      'PASSWORD_RESET',
      expect.any(Date),
      ctx.tx,
    );
    const created = ctx.authTokensRepository.create.mock.calls[0]!;
    expect(created[0]).toEqual(
      expect.objectContaining({
        userId: 1n,
        tokenType: 'PASSWORD_RESET',
        tokenHash: sha256(rawToken),
      }),
    );
    expect(
      JSON.stringify(created, (_k, v) =>
        typeof v === 'bigint' ? String(v) : v,
      ),
    ).not.toContain(rawToken);
  });

  it.each([
    ['an unknown email', null],
    ['a pending account', { status: 'PENDING_VERIFICATION' }],
    ['a disabled account', { status: 'DISABLED' }],
    ['a deleted account', { deletedAt: new Date() }],
  ])('answers identically and sends nothing for %s', async (_name, user) => {
    const ctx = build({ user });
    await expect(ctx.service.forgotPassword('qa@example.com')).resolves.toEqual(
      { sent: true },
    );
    expect(ctx.emailService.send).not.toHaveBeenCalled();
    expect(ctx.authTokensRepository.create).not.toHaveBeenCalled();
    expect(ctx.limiter.allow).not.toHaveBeenCalled();
  });

  it('answers identically when the budgets refuse or the provider fails', async () => {
    const refused = build({ allowed: false });
    await expect(
      refused.service.forgotPassword('qa@example.com'),
    ).resolves.toEqual({ sent: true });
    expect(refused.prisma.$transaction).not.toHaveBeenCalled();
    expect(refused.emailService.send).not.toHaveBeenCalled();

    const failing = build({ sendFails: true });
    await expect(
      failing.service.forgotPassword('qa@example.com'),
    ).resolves.toEqual({ sent: true });
  });
});

describe('AuthService resetPassword', () => {
  const token = 'r'.repeat(43);

  it('consumes the token, sets the password and revokes every session', async () => {
    const ctx = build();
    await expect(
      ctx.service.resetPassword(token, 'new-password-123'),
    ).resolves.toEqual({
      ok: true,
    });

    expect(ctx.authTokensRepository.findUsable.mock.calls[0]![0]).toBe(
      'PASSWORD_RESET',
    );
    expect(ctx.authTokensRepository.findUsable.mock.calls[0]![1]).toBe(
      sha256(token),
    );
    expect(ctx.authTokensRepository.consume).toHaveBeenCalledWith(
      9n,
      expect.any(Date),
      ctx.tx,
    );
    expect(ctx.usersService.setPasswordForActive).toHaveBeenCalledWith(
      1n,
      'new-hash',
      ctx.tx,
    );
    expect(ctx.sessionsRepository.revokeAllForUser).toHaveBeenCalledWith(
      1n,
      ctx.tx,
    );
    expect(ctx.realtime.userChanged).toHaveBeenCalledWith(
      'user-public',
      'access',
    );
    expect(ctx.usersService.lockById.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.authTokensRepository.consume.mock.invocationCallOrder[0]!,
    );
  });

  it('never hashes or changes anything for a token that is not usable', async () => {
    const ctx = build({ usable: [null] });
    await expect(
      ctx.service.resetPassword(token, 'new-password-123'),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_TOKEN_INVALID' },
    });
    expect(ctx.passwordService.hash).not.toHaveBeenCalled();
    expect(ctx.usersService.setPasswordForActive).not.toHaveBeenCalled();
  });

  it.each([
    ['the token was consumed concurrently', { consumed: 0 }],
    ['the account is no longer active', { updated: 0 }],
  ])(
    'rejects with AUTH_TOKEN_INVALID and revokes nothing when %s',
    async (_n, options) => {
      const ctx = build(options);
      await expect(
        ctx.service.resetPassword(token, 'new-password-123'),
      ).rejects.toMatchObject({ response: { code: 'AUTH_TOKEN_INVALID' } });
      expect(ctx.sessionsRepository.revokeAllForUser).not.toHaveBeenCalled();
      expect(ctx.realtime.userChanged).not.toHaveBeenCalled();
    },
  );
});

describe('AuthService changePassword', () => {
  const caller = {
    id: 1n,
    publicId: 'user-public',
    sessionId: 77n,
    sessionPublicId: 'session-current',
    email: 'qa@example.com',
    roles: ['CANDIDATE'],
  } as never;

  it('verifies the current password, sets the new one and spares only the current session', async () => {
    const ctx = build();
    await expect(
      ctx.service.changePassword(caller, 'old-password', 'new-password-123'),
    ).resolves.toEqual({ ok: true });

    expect(ctx.passwordService.verify).toHaveBeenCalledWith(
      'old-hash',
      'old-password',
    );
    expect(ctx.usersService.setPasswordForActive).toHaveBeenCalledWith(
      1n,
      'new-hash',
      ctx.tx,
    );
    expect(ctx.sessionsRepository.revokeAllForUser).toHaveBeenCalledWith(
      1n,
      ctx.tx,
      77n,
    );
    expect(ctx.realtime.sessionRevoked).toHaveBeenCalledTimes(2);
    expect(ctx.realtime.sessionRevoked).toHaveBeenCalledWith('s-other-1');
    expect(ctx.realtime.sessionRevoked).not.toHaveBeenCalledWith(
      'session-current',
    );
    expect(ctx.throttle.reset).toHaveBeenCalled();
  });

  it('rejects a wrong current password, counts it and changes nothing', async () => {
    const ctx = build({ verify: false });
    await expect(
      ctx.service.changePassword(caller, 'wrong', 'new-password-123'),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_CURRENT_PASSWORD_INVALID' },
    });
    expect(ctx.throttle.recordFailure).toHaveBeenCalledTimes(1);
    expect(ctx.passwordService.hash).not.toHaveBeenCalled();
    expect(ctx.sessionsRepository.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('is refused while throttled, before any password work', async () => {
    const ctx = build({ throttleLocked: true });
    await expect(
      ctx.service.changePassword(caller, 'old-password', 'new-password-123'),
    ).rejects.toBeInstanceOf(LoginThrottledException);
    expect(ctx.passwordService.verify).not.toHaveBeenCalled();
  });

  it('loses to a password change that happened during the Argon2 check', async () => {
    const ctx = build();
    ctx.usersService.findByIdInTransaction.mockResolvedValue({
      ...activeUser,
      passwordHash: 'changed-elsewhere',
    });
    await expect(
      ctx.service.changePassword(caller, 'old-password', 'new-password-123'),
    ).rejects.toMatchObject({
      response: { code: 'AUTH_CURRENT_PASSWORD_INVALID' },
    });
    expect(ctx.usersService.setPasswordForActive).not.toHaveBeenCalled();
  });
});

describe('AuthService login throttle', () => {
  const credentials = { email: 'qa@example.com', password: 'wrong-password' };

  it('refuses a locked email before touching the user or any password hash', async () => {
    const ctx = build({ throttleLocked: true });
    await expect(ctx.service.login(credentials, {})).rejects.toBeInstanceOf(
      LoginThrottledException,
    );
    expect(ctx.usersService.findByEmail).not.toHaveBeenCalled();
    expect(ctx.passwordService.verify).not.toHaveBeenCalled();
    expect(ctx.passwordService.verifyAgainstDummy).not.toHaveBeenCalled();
  });

  it('treats an unknown email like a wrong password: dummy Argon2 and one counted failure', async () => {
    const ctx = build({ user: null });
    await expect(ctx.service.login(credentials, {})).rejects.toMatchObject({
      status: 401,
      message: 'Invalid email or password',
    });
    expect(ctx.passwordService.verifyAgainstDummy).toHaveBeenCalledWith(
      'wrong-password',
    );
    expect(ctx.throttle.recordFailure).toHaveBeenCalledWith(
      'login:qa@example.com',
    );
    expect(ctx.throttle.reset).not.toHaveBeenCalled();
  });

  it('counts a wrong password against the same key as an unknown email', async () => {
    const ctx = build({ verify: false });
    await expect(ctx.service.login(credentials, {})).rejects.toMatchObject({
      status: 401,
    });
    expect(ctx.passwordService.verifyAgainstDummy).not.toHaveBeenCalled();
    expect(ctx.throttle.recordFailure).toHaveBeenCalledWith(
      'login:qa@example.com',
    );
  });

  it('does not count a correct password on an inactive account', async () => {
    const ctx = build({ user: { status: 'DISABLED' } });
    await expect(
      ctx.service.login({ ...credentials, password: 'right' }, {}),
    ).rejects.toThrow('Account is not active');
    expect(ctx.throttle.recordFailure).not.toHaveBeenCalled();
  });
});

describe('AuthService login success', () => {
  it('writes lastLoginAt in the login transaction and clears the throttle', async () => {
    const ctx = build();
    const tokens = {
      getSessionExpiresAt: () => new Date(Date.now() + 60_000),
      hashRefreshToken: () => 'hash',
      issueTokenPair: async () => ({
        accessToken: 'a',
        refreshToken: 'r',
        accessTokenExpiresIn: 1,
        refreshTokenExpiresIn: 1,
      }),
    };
    const create = jest.fn(async () => ({
      id: 7n,
      publicId: 'session-public',
      expiresAt: new Date(Date.now() + 60_000),
    }));
    const service = new AuthService(
      ctx.prisma as never,
      Object.assign(ctx.usersService, {
        recordLogin: jest.fn(async () => undefined),
        toPublicIdentity: () => ({ id: 'user-public' }),
      }) as never,
      { create, updateRefreshTokenHash: async () => undefined } as never,
      {} as never,
      ctx.passwordService as never,
      tokens as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      ctx.realtime as never,
      ctx.throttle as never,
    );
    await service.login({ email: 'qa@example.com', password: 'right' }, {});
    const usersService = ctx.usersService as unknown as {
      recordLogin: jest.Mock;
    };
    expect(usersService.recordLogin).toHaveBeenCalledWith(
      1n,
      expect.any(Date),
      ctx.tx,
    );
    expect(usersService.recordLogin.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0]!,
    );
    expect(ctx.throttle.reset).toHaveBeenCalledWith('login:qa@example.com');
  });
});

describe('AuthService verification email budgets', () => {
  const pending = {
    status: 'PENDING_VERIFICATION',
    emailVerifiedAt: null,
  };

  it.each([
    ['unknown', null],
    ['active', {}],
    [
      'verified but flagged pending',
      { ...pending, emailVerifiedAt: new Date() },
    ],
  ])(
    'resend for a %s address spends no budget and mails nothing',
    async (_n, user) => {
      const ctx = build({ user });
      await expect(
        ctx.service.resendVerification('qa@example.com', '203.0.113.1'),
      ).resolves.toEqual({ sent: true });
      expect(ctx.limiter.allow).not.toHaveBeenCalled();
      expect(ctx.authTokensRepository.invalidate).not.toHaveBeenCalled();
      expect(ctx.emailService.send).not.toHaveBeenCalled();
    },
  );

  it('register for an already-registered unverified email answers like a fresh one', async () => {
    const ctx = build({ user: pending });
    await expect(
      ctx.service.register(
        { email: 'qa@example.com' },
        { ipAddress: '203.0.113.1' },
      ),
    ).resolves.toEqual({
      email: 'qa@example.com',
      verificationRequired: true,
      emailSent: true,
    });
    expect(ctx.limiter.allow).toHaveBeenCalledWith(
      'qa@example.com',
      '203.0.113.1',
    );
    expect(ctx.emailService.send).toHaveBeenCalledTimes(1);
  });

  it('register for an unverified email still reports a refusal by the budgets as emailSent false', async () => {
    const ctx = build({ user: pending, allowed: false });
    await expect(
      ctx.service.register({ email: 'qa@example.com' }),
    ).resolves.toMatchObject({ verificationRequired: true, emailSent: false });
    expect(ctx.authTokensRepository.invalidate).not.toHaveBeenCalled();
  });

  it('register for an active email is still a conflict', async () => {
    const ctx = build();
    await expect(
      ctx.service.register({ email: 'qa@example.com' }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
