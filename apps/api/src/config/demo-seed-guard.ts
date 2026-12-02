import type { PrismaClient } from '../generated/prisma/client';
import { parseDatabaseUrl } from './database.config';

export const DEMO_DATABASE_NAME_PREFIXES = [
  'hiresense_dev',
  'hiresense_test',
] as const;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class DemoSeedRefusedError extends Error {
  constructor(reason: string) {
    super(`Demo seed refused: ${reason}`);
    this.name = 'DemoSeedRefusedError';
  }
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    LOOPBACK_HOSTS.has(normalized) || /^127(\.\d{1,3}){3}$/.test(normalized)
  );
}

/**
 * Pure guard for every path that creates demo identities (known email, known
 * password). `databaseUrl` is the effective URL after `resolveDatabaseUrl`.
 * Only host and database name are ever reported; credentials never are.
 * There is no production override.
 */
export function assertDemoSeedAllowed(
  databaseUrl: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new DemoSeedRefusedError('NODE_ENV=production is never allowed');
  }
  if (!databaseUrl) {
    throw new DemoSeedRefusedError('no database connection is configured');
  }
  const parsed = parseDatabaseUrl(databaseUrl);
  if (!parsed.host || !parsed.database) {
    throw new DemoSeedRefusedError(
      'the effective database URL is malformed or has no host/database name',
    );
  }
  const target = `host=${parsed.host} database=${parsed.database}`;
  if (!isLoopbackHost(parsed.host)) {
    throw new DemoSeedRefusedError(
      `host must be loopback (localhost, 127.0.0.0/8, ::1) (${target})`,
    );
  }
  if (
    !DEMO_DATABASE_NAME_PREFIXES.some((p) => parsed.database!.startsWith(p))
  ) {
    throw new DemoSeedRefusedError(
      `database name must start with ${DEMO_DATABASE_NAME_PREFIXES.join(' or ')} (${target})`,
    );
  }
  if (env.OPS_SEED_ALLOW_DEMO !== 'YES') {
    throw new DemoSeedRefusedError(
      `OPS_SEED_ALLOW_DEMO must be exactly YES (${target})`,
    );
  }
}

/**
 * Create a demo identity, or reuse an existing one only when it is already
 * active with the expected role. An existing account is never modified:
 * no password, status, role, or reactivation writes. Any other state stops
 * the seed so the owner can reconcile it.
 */
export async function ensureDemoUser(
  prisma: PrismaClient,
  email: string,
  roleCode: 'ADMIN' | 'CANDIDATE' | 'RECRUITER',
  passwordHash: string,
) {
  const role = await prisma.role.findUniqueOrThrow({
    where: { code: roleCode },
  });
  const existing = await prisma.user.findUnique({
    where: { email },
    include: { userRoles: true },
  });
  if (existing) {
    if (
      existing.status !== 'ACTIVE' ||
      existing.deletedAt ||
      !existing.userRoles.some((item) => item.roleId === role.id)
    ) {
      throw new DemoSeedRefusedError(
        `existing account ${email} is not active with role ${roleCode}; reconcile it manually`,
      );
    }
    return existing;
  }
  return prisma.user.create({
    data: {
      email,
      passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      userRoles: { create: { roleId: role.id } },
    },
  });
}
