export interface RetentionConfiguration {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
  maxBatches: number;
  authSessionDays: number;
  authTokenDays: number;
  notificationDays: number;
  embeddingDays: number;
  uploadHours: number;
  /** 0 keeps audit events forever (default). */
  auditDays: number;
}

function integerSetting(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  return value;
}

export function resolveRetentionConfig(
  env: NodeJS.ProcessEnv = process.env,
): RetentionConfiguration {
  const enabledRaw = env.WORKER_RETENTION_ENABLED?.trim().toLowerCase();
  if (enabledRaw && enabledRaw !== 'true' && enabledRaw !== 'false')
    throw new Error('WORKER_RETENTION_ENABLED must be true or false');
  return {
    enabled: enabledRaw !== 'false',
    intervalMs: integerSetting(
      env,
      'WORKER_RETENTION_INTERVAL_MS',
      86_400_000,
      60_000,
      604_800_000,
    ),
    batchSize: integerSetting(
      env,
      'WORKER_RETENTION_BATCH_SIZE',
      1000,
      1,
      10_000,
    ),
    maxBatches: integerSetting(
      env,
      'WORKER_RETENTION_MAX_BATCHES',
      50,
      1,
      1000,
    ),
    authSessionDays: integerSetting(
      env,
      'WORKER_RETENTION_AUTH_SESSION_DAYS',
      30,
      1,
      3650,
    ),
    authTokenDays: integerSetting(
      env,
      'WORKER_RETENTION_AUTH_TOKEN_DAYS',
      7,
      1,
      3650,
    ),
    notificationDays: integerSetting(
      env,
      'WORKER_RETENTION_NOTIFICATION_DAYS',
      90,
      1,
      3650,
    ),
    embeddingDays: integerSetting(
      env,
      'WORKER_RETENTION_EMBEDDING_DAYS',
      30,
      1,
      3650,
    ),
    uploadHours: integerSetting(
      env,
      'WORKER_RETENTION_UPLOAD_HOURS',
      24,
      1,
      8760,
    ),
    auditDays: integerSetting(env, 'WORKER_RETENTION_AUDIT_DAYS', 0, 0, 36_500),
  };
}
