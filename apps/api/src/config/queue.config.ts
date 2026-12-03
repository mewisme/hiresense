import { tuning } from './tuning';

function parseBoolean(
  value: string | undefined,
  name: string,
  fallback: boolean,
): boolean {
  if (value === undefined || value === '') return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  throw new Error(
    `Invalid boolean for ${name}: expected true or false (received: ${value})`,
  );
}

function boundedInt(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export interface ParsedValkeyUrl {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: number;
  tls?: boolean;
}

export function parseValkeyUrl(urlString: string): ParsedValkeyUrl {
  const trimmed = urlString.trim();
  const isValkeys = trimmed.startsWith('valkeys://');
  const isValkey = trimmed.startsWith('valkey://');
  const normalized = isValkeys
    ? trimmed.replace(/^valkeys:\/\//, 'rediss://')
    : isValkey
      ? trimmed.replace(/^valkey:\/\//, 'redis://')
      : trimmed;

  const parsed = new URL(normalized);
  const isTls =
    parsed.protocol === 'rediss:' ||
    parsed.searchParams.get('tls') === 'true' ||
    parsed.searchParams.get('ssl') === 'true';

  let database: number | undefined;
  if (parsed.pathname && parsed.pathname.length > 1) {
    const rawDb = parsed.pathname.slice(1);
    const parsedDb = parseInt(rawDb, 10);
    if (!Number.isNaN(parsedDb)) {
      database = parsedDb;
    }
  }

  return {
    host: parsed.hostname || undefined,
    port: parsed.port ? parseInt(parsed.port, 10) : undefined,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    database,
    tls: isTls,
  };
}

export function resolveQueueConfig(env: NodeJS.ProcessEnv = process.env) {
  const connectionString = env.BACKEND_VALKEY_URL?.trim();
  let parsedFromUrl: ParsedValkeyUrl | undefined;
  if (connectionString) {
    try {
      parsedFromUrl = parseValkeyUrl(connectionString);
    } catch (error) {
      throw new Error(
        `Invalid BACKEND_VALKEY_URL: ${(error as Error).message}`,
        { cause: error },
      );
    }
  }

  const explicitHost = env.BACKEND_VALKEY_HOST;
  const host = explicitHost?.trim() || parsedFromUrl?.host || '127.0.0.1';

  const isTlsExplicit =
    env.BACKEND_VALKEY_TLS !== undefined && env.BACKEND_VALKEY_TLS !== ''
      ? parseBoolean(env.BACKEND_VALKEY_TLS, 'BACKEND_VALKEY_TLS', false)
      : undefined;

  if (isTlsExplicit === false && parsedFromUrl?.tls) {
    throw new Error(
      'BACKEND_VALKEY_TLS=false contradicts the TLS scheme of BACKEND_VALKEY_URL (rediss/valkeys or tls/ssl=true); leave BACKEND_VALKEY_TLS empty or set it to true',
    );
  }

  const tls = isTlsExplicit ?? parsedFromUrl?.tls ?? false;

  const explicitPort = env.BACKEND_VALKEY_PORT;
  let port: number;
  if (parsedFromUrl?.port !== undefined) {
    port = parsedFromUrl.port;
  } else if (explicitPort !== undefined && explicitPort !== '') {
    port = Number(explicitPort);
  } else {
    port = tls ? 6380 : 6379;
  }

  const explicitUsername = env.BACKEND_VALKEY_USERNAME;
  const username =
    parsedFromUrl?.username ??
    (explicitUsername !== undefined && explicitUsername !== ''
      ? explicitUsername
      : undefined);

  const explicitPassword = env.BACKEND_VALKEY_PASSWORD;
  const password =
    parsedFromUrl?.password ??
    (explicitPassword !== undefined && explicitPassword !== ''
      ? explicitPassword
      : undefined);

  const explicitDatabase = env.BACKEND_VALKEY_DATABASE;
  const database =
    parsedFromUrl?.database !== undefined
      ? parsedFromUrl.database
      : explicitDatabase !== undefined && explicitDatabase !== ''
        ? Number(explicitDatabase)
        : 0;

  const baseDelayMs = boundedInt(
    'WORKER_RECOVERY_BASE_DELAY_MS',
    env.WORKER_RECOVERY_BASE_DELAY_MS,
    60_000,
    1_000,
    3_600_000,
  );
  const recovery = {
    enabled: env.WORKER_RECOVERY_ENABLED?.trim().toLowerCase() !== 'false',
    maxAttempts: boundedInt(
      'WORKER_RECOVERY_MAX_ATTEMPTS',
      env.WORKER_RECOVERY_MAX_ATTEMPTS,
      5,
      1,
      20,
    ),
    baseDelayMs,
    maxDelayMs: boundedInt(
      'WORKER_RECOVERY_MAX_DELAY_MS',
      env.WORKER_RECOVERY_MAX_DELAY_MS,
      Math.max(7_200_000, baseDelayMs),
      baseDelayMs,
      86_400_000,
    ),
    batchSize: boundedInt(
      'WORKER_RECOVERY_BATCH_SIZE',
      env.WORKER_RECOVERY_BATCH_SIZE,
      50,
      1,
      200,
    ),
    failedWindowHours: boundedInt(
      'WORKER_RECOVERY_FAILED_WINDOW_HOURS',
      env.WORKER_RECOVERY_FAILED_WINDOW_HOURS,
      24,
      1,
      720,
    ),
    missingWindowHours: boundedInt(
      'WORKER_RECOVERY_MISSING_WINDOW_HOURS',
      env.WORKER_RECOVERY_MISSING_WINDOW_HOURS,
      72,
      1,
      720,
    ),
  };

  return {
    url: connectionString || undefined,
    host,
    port,
    username,
    password,
    database,
    tls,
    prefix: env.BACKEND_QUEUE_PREFIX ?? 'hiresense',
    maxAttempts: Number(env.BACKEND_QUEUE_MAX_ATTEMPTS ?? 4),
    backoffMs: Number(env.BACKEND_QUEUE_BACKOFF_MS ?? 2000),
    lockDurationMs: boundedInt(
      'BACKEND_QUEUE_LOCK_DURATION_MS',
      env.BACKEND_QUEUE_LOCK_DURATION_MS,
      30_000,
      5_000,
      3_600_000,
    ),
    stalledIntervalMs: boundedInt(
      'BACKEND_QUEUE_STALLED_INTERVAL_MS',
      env.BACKEND_QUEUE_STALLED_INTERVAL_MS,
      30_000,
      5_000,
      3_600_000,
    ),
    workerConcurrency: Number(
      env.WORKER_QUEUE_CONCURRENCY ?? tuning.workerQueueConcurrency,
    ),
    reconcileIntervalMs: Number(
      env.WORKER_QUEUE_RECONCILE_INTERVAL_MS ?? 30000,
    ),
    workerPort: Number(env.WORKER_PORT ?? 4100),
    recovery,
  };
}

export const queueConfig = () => ({
  queue: resolveQueueConfig(),
});
