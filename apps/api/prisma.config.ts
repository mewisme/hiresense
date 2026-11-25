import { defineConfig, env } from 'prisma/config';
import { resolveDatabaseUrl } from './src/config/database.config';

function resolvePrismaDatabaseUrl(): string {
  const direct = resolveDatabaseUrl();
  if (direct && direct.trim() !== '') {
    process.env.DATABASE_URL = direct.trim();
    return direct.trim();
  }

  return env('DATABASE_URL');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'pnpm --filter @hiresense/seed run database',
  },
  datasource: {
    url: resolvePrismaDatabaseUrl(),
  },
});
