import { resolveDatabaseUrl } from '../src/config/database.config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'qa-admin@hiresense.life';
const TARGET_EMAIL = 'qa-admin-target@hiresense.life';

async function upsertQaUser(
  prisma: PrismaClient,
  email: string,
  roleCode: 'ADMIN' | 'CANDIDATE',
  passwordHash: string,
) {
  const role = await prisma.role.findUniqueOrThrow({
    where: { code: roleCode },
  });
  const user = await prisma.user.upsert({
    where: { email },
    create: { email, passwordHash, status: 'ACTIVE' },
    update: { passwordHash, status: 'ACTIVE', deletedAt: null },
  });
  await prisma.authSession.deleteMany({ where: { userId: user.id } });
  await prisma.userRole.deleteMany({ where: { userId: user.id } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return user;
}

async function main() {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString)
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* is required');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    await upsertQaUser(prisma, ADMIN_EMAIL, 'ADMIN', passwordHash);
    await upsertQaUser(prisma, TARGET_EMAIL, 'CANDIDATE', passwordHash);
    console.log('Admin QA fixture ready.');
    console.log(`  ${ADMIN_EMAIL} / ${PASSWORD}`);
    console.log(`  target: ${TARGET_EMAIL}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
