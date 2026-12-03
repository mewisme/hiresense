import { tuning } from './tuning';

export interface ParsedDatabaseUrl {
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  schema?: string;
}

export function parseDatabaseUrl(url: string): ParsedDatabaseUrl {
  try {
    const parsed = new URL(url);
    const schema = parsed.searchParams.get('schema') || undefined;
    const database =
      parsed.pathname && parsed.pathname.length > 1
        ? decodeURIComponent(parsed.pathname.slice(1))
        : undefined;

    return {
      host: parsed.hostname || undefined,
      port: parsed.port ? parseInt(parsed.port, 10) : 5432,
      user: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      database,
      schema,
    };
  } catch {
    return {};
  }
}

export function resolveDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const directUrl = env.DATABASE_URL;
  if (directUrl && directUrl.trim() !== '') {
    return directUrl.trim();
  }

  const host = env.BACKEND_DATABASE_HOST;
  const port = env.BACKEND_DATABASE_PORT || '5432';
  const user = env.BACKEND_DATABASE_USER;
  const password = env.BACKEND_DATABASE_PASSWORD;
  const db = env.BACKEND_DATABASE_NAME;
  const schema = env.BACKEND_DATABASE_SCHEMA || 'public';
  const sslmode = env.BACKEND_DATABASE_SSLMODE;

  if (host || db || user || env.BACKEND_DATABASE_PORT) {
    const encodedUser = encodeURIComponent(user || 'postgres');
    const passPart =
      password !== undefined ? `:${encodeURIComponent(password)}` : '';
    const resolvedHost = host || 'localhost';
    const resolvedDb = encodeURIComponent(db || 'hiresense');
    const queryParts: string[] = [];
    if (schema) queryParts.push(`schema=${encodeURIComponent(schema)}`);
    if (sslmode) queryParts.push(`sslmode=${encodeURIComponent(sslmode)}`);
    const query = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
    return `postgresql://${encodedUser}${passPart}@${resolvedHost}:${port}/${resolvedDb}${query}`;
  }

  return undefined;
}

export function createDatabaseConfig(
  scope: 'api' | 'worker' | 'ops',
  environment: NodeJS.ProcessEnv = process.env,
) {
  const url = resolveDatabaseUrl(environment);
  const parsed = url ? parseDatabaseUrl(url) : {};
  const poolKey = {
    api: 'API_DATABASE_POOL_MAX',
    worker: 'WORKER_DATABASE_POOL_MAX',
    ops: 'OPS_DATABASE_POOL_MAX',
  }[scope];
  const maxConnections = Number(
    environment[poolKey] ?? tuning.databasePoolMax[scope],
  );
  if (!Number.isSafeInteger(maxConnections) || maxConnections < 1) {
    throw new Error(`${poolKey} must be a positive integer`);
  }

  return {
    database: {
      url,
      host: parsed.host,
      port: parsed.port,
      user: parsed.user,
      name: parsed.database,
      schema: parsed.schema ?? 'public',
      maxConnections,
      timezone: 'UTC',
    },
  };
}

export const databaseConfig = () => createDatabaseConfig('api');
