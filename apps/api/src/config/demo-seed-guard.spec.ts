import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '../generated/prisma/client';
import {
  assertDemoSeedAllowed,
  DemoSeedRefusedError,
  ensureDemoUser,
} from './demo-seed-guard';

const OPT_IN = { OPS_SEED_ALLOW_DEMO: 'YES' } as NodeJS.ProcessEnv;
const LOCAL_URL =
  'postgresql://postgres:s3cret@127.0.0.1:5432/hiresense_dev?schema=public';

describe('assertDemoSeedAllowed', () => {
  it.each([
    LOCAL_URL,
    'postgresql://u:p@localhost:5432/hiresense_test_ci?schema=public',
    'postgresql://u:p@[::1]:5432/hiresense_dev_2',
  ])('allows a loopback dev/test database with opt-in: %s', (url) => {
    expect(() => assertDemoSeedAllowed(url, OPT_IN)).not.toThrow();
  });

  it('refuses production regardless of everything else', () => {
    expect(() =>
      assertDemoSeedAllowed(LOCAL_URL, { ...OPT_IN, NODE_ENV: 'production' }),
    ).toThrow(DemoSeedRefusedError);
  });

  it('refuses without the exact opt-in', () => {
    expect(() => assertDemoSeedAllowed(LOCAL_URL, {})).toThrow(
      'OPS_SEED_ALLOW_DEMO',
    );
    expect(() =>
      assertDemoSeedAllowed(LOCAL_URL, { OPS_SEED_ALLOW_DEMO: 'yes' }),
    ).toThrow('OPS_SEED_ALLOW_DEMO');
  });

  it('refuses non-loopback hosts and shows only host and database name', () => {
    const url =
      'postgresql://admin:top-secret@db.example.com:5432/hiresense_dev';
    let message = '';
    try {
      assertDemoSeedAllowed(url, OPT_IN);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('host=db.example.com');
    expect(message).toContain('database=hiresense_dev');
    expect(message).not.toContain('top-secret');
    expect(message).not.toContain('admin');
  });

  it('refuses databases without a dev/test prefix', () => {
    expect(() =>
      assertDemoSeedAllowed(
        'postgresql://u:p@localhost:5432/hiresense?schema=public',
        OPT_IN,
      ),
    ).toThrow('database name must start with');
  });

  it.each([undefined, '', 'not a url', 'postgresql://u:p@localhost'])(
    'refuses a missing or malformed URL (%p)',
    (url) => {
      expect(() => assertDemoSeedAllowed(url, OPT_IN)).toThrow(
        DemoSeedRefusedError,
      );
    },
  );
});

describe('ensureDemoUser', () => {
  function fakePrisma(existing: unknown) {
    const create = jest.fn(async (args: unknown) => args);
    const update = jest.fn();
    const userRoleCreate = jest.fn();
    const prisma = {
      role: { findUniqueOrThrow: jest.fn(async () => ({ id: 7n })) },
      user: {
        findUnique: jest.fn(async () => existing),
        create,
        update,
      },
      userRole: { create: userRoleCreate },
    } as unknown as PrismaClient;
    return { prisma, create, update, userRoleCreate };
  }

  it('creates a verified active account when absent', async () => {
    const { prisma, create } = fakePrisma(null);
    await ensureDemoUser(prisma, 'a@x.test', 'ADMIN', 'hash');
    const data = (create.mock.calls[0][0] as { data: Record<string, unknown> })
      .data;
    expect(data.status).toBe('ACTIVE');
    expect(data.emailVerifiedAt).toBeInstanceOf(Date);
    expect(data.passwordHash).toBe('hash');
  });

  it('reuses an active account that already has the role without writing', async () => {
    const existing = {
      id: 1n,
      status: 'ACTIVE',
      deletedAt: null,
      userRoles: [{ roleId: 7n }],
    };
    const { prisma, create, update, userRoleCreate } = fakePrisma(existing);
    await expect(
      ensureDemoUser(prisma, 'a@x.test', 'ADMIN', 'hash'),
    ).resolves.toBe(existing);
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(userRoleCreate).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'DISABLED', deletedAt: null, userRoles: [{ roleId: 7n }] },
    { status: 'ACTIVE', deletedAt: new Date(), userRoles: [{ roleId: 7n }] },
    { status: 'ACTIVE', deletedAt: null, userRoles: [{ roleId: 8n }] },
  ])(
    'stops without writing when the existing account differs: %j',
    async (partial) => {
      const { prisma, create, update, userRoleCreate } = fakePrisma({
        id: 1n,
        ...partial,
      });
      await expect(
        ensureDemoUser(prisma, 'a@x.test', 'ADMIN', 'hash'),
      ).rejects.toThrow(DemoSeedRefusedError);
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(userRoleCreate).not.toHaveBeenCalled();
    },
  );
});
