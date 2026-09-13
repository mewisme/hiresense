export const queueConfig = () => ({
  queue: {
    host: process.env.VALKEY_HOST ?? '127.0.0.1',
    port: Number(process.env.VALKEY_PORT ?? 6379),
    username: process.env.VALKEY_USERNAME || undefined,
    password: process.env.VALKEY_PASSWORD || undefined,
    database: Number(process.env.VALKEY_DATABASE ?? 0),
    prefix: process.env.QUEUE_PREFIX ?? 'hiresense',
    maxAttempts: Number(process.env.QUEUE_MAX_ATTEMPTS ?? 4),
    backoffMs: Number(process.env.QUEUE_BACKOFF_MS ?? 2000),
    workerConcurrency: Number(process.env.QUEUE_WORKER_CONCURRENCY ?? 2),
    reconcileIntervalMs: Number(
      process.env.QUEUE_RECONCILE_INTERVAL_MS ?? 30000,
    ),
    workerPort: Number(process.env.WORKER_PORT ?? 4100),
  },
});
