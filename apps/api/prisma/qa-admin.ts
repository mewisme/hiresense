import { resolveDatabaseUrl } from '../src/config/database.config';
import {
  assertDemoSeedAllowed,
  ensureDemoUser,
} from '../src/config/demo-seed-guard';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'qa-admin@hiresense.life';
const TARGET_EMAIL = 'qa-admin-target@hiresense.life';

async function main() {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString)
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* is required');
  assertDemoSeedAllowed(connectionString);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    await ensureDemoUser(prisma, ADMIN_EMAIL, 'ADMIN', passwordHash);
    await ensureDemoUser(prisma, TARGET_EMAIL, 'CANDIDATE', passwordHash);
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
