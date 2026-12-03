/**
 * Host-sized runtime knobs, the single place to tune them for the server the API and worker run on.
 * They are fallbacks only: an environment variable (config.yml key) always wins, so a deployment
 * that must differ can still override one value. Secrets, endpoints, feature switches and model
 * choices belong in config.yml, never here.
 *
 * Sized for the single deploy host (20 logical cores, PostgreSQL on the same machine, default
 * `max_connections` 100): api 10 + worker 10 + ops tools 4 stay far below the server limit.
 */
export const tuning = {
  /** PostgreSQL pool size per process (API_/WORKER_/OPS_DATABASE_POOL_MAX). */
  databasePoolMax: { api: 10, worker: 10, ops: 4 },
  /** Parallel `ai-workloads` jobs per worker (WORKER_QUEUE_CONCURRENCY). */
  workerQueueConcurrency: 2,
  /** Run is stale after this long without a heartbeat (BACKEND_AI_STALE_RUN_AFTER_MS). */
  staleRunAfterMs: 420_000,
  /** Concurrent remote LLM calls per process (BACKEND_AI_LLM_API_CONCURRENCY). */
  remoteLlmConcurrency: 8,
} as const;
