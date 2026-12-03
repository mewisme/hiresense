# Operations Runbook

Covers Docker Compose deployments, host production processes, observability, notifications/realtime operations, backup/restore, migrations, and incident triage. PostgreSQL is canonical for all durable state; Valkey is recoverable delivery/coordination state only.

## 1. Docker Compose Deployment

Copy `config.example.yml` to a deployment-only `config.yml` outside Git (restricted permissions, e.g. `/etc/hiresense/config.yml`) and `compose.example.yml` to `compose.yml` (gitignored; edit it freely for this host). The launcher turns the config into the variables Compose interpolates and writes one temporary env file per service (`api`, `worker`, `ai`) holding every variable that service may read, so a new setting never needs a line in `compose.yml` (`scripts/run-scoped-env.mjs compose --config <file> -- docker compose ...`; `pnpm compose:prod` does the same with the repository `config.yml`). Running `docker compose` without the launcher fails on the missing `HIRESENSE_SERVICE_ENV_DIR`. There is no `.env` and no `--env-file`. Runtime secrets are never passed as image build arguments. Set `infra.cliproxy.apiKey` (and `backend.ai.api.key` to the same value) when using the bundled CLIProxyAPI gateway; see `docs/AI_SYSTEM.md` §7.

```bash
# Deployment (postgres, valkey, cliproxy, ai on NVIDIA GPU, migrate, api, worker)
node scripts/run-scoped-env.mjs compose --config /etc/hiresense/config.yml -- docker compose --profile prod up -d --build

# Include containerized web
node scripts/run-scoped-env.mjs compose --config /etc/hiresense/config.yml -- docker compose --profile prod --profile web up -d --build

# Prometheus + Grafana (requires infra.grafana.adminPassword in config.yml; Grafana refuses to start without it)
node scripts/run-scoped-env.mjs compose --config /etc/hiresense/config.yml -- docker compose --profile prod --profile observability up -d --build
```

CPU-only host: in `compose.yml` set the `ai` build `target` to `runner-cpu`, the image to `hiresense-ai-rust:local` and remove `gpus: all`. External managed PostgreSQL/Valkey: delete the `postgres`/`valkey` services and their `depends_on` entries from `compose.yml`, then set `database.url` (or `backend.database.*`) and `backend.valkey.*` in the config. Production defaults that differ from the services' own defaults (GPU embeddings, deterministic sampling, eager loading) are pinned in the `ai` service `environment` and the shared backend block of `compose.example.yml`; config values still override them.

### Service & Profile Topology (`compose.example.yml`)

| Service      | Profiles        | Port Publishing                                           | Dependencies & Notes                                                                                                                                                                                           |
| ------------ | --------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`   | `dev`, `prod`   | `127.0.0.1:${INFRA_POSTGRES_PUBLISHED_PORT:-5432}:5432`   | `pgvector/pgvector:pg18-trixie` (`@sha256`), volume `postgres_data`                                                                                                                                            |
| `valkey`     | `dev`, `prod`   | `127.0.0.1:${INFRA_VALKEY_PUBLISHED_PORT:-6379}:6379`     | `valkey/valkey:9.1.2-alpine` (`@sha256`), AOF (`everysec`), `noeviction`, volume `valkey_data`                                                                                                                 |
| `cliproxy`   | `dev`, `prod`   | `127.0.0.1:${INFRA_CLIPROXY_PUBLISHED_PORT:-8317}:8317`   | `eceasy/cli-proxy-api:v8.1.12` (`@sha256`), OpenAI-compatible Codex gateway, config rendered from `deploy/cliproxyapi/config.template.yaml`, volume `cliproxy_auth`, login `pnpm cliproxy:login` (device code) |
| `migrate`    | `prod`          | None                                                      | One-shot `prisma migrate deploy` (`restart: 'no'`), waits for `postgres` healthy                                                                                                                               |
| `ai`         | `prod`          | Internal only (`:8000`)                                   | Volume `ai_model_cache:/models`, healthcheck `GET /ready?capabilities=pdf` (grace `INFRA_AI_HEALTH_START_PERIOD=5m`)                                                                                           |
| `api`        | `prod`          | `127.0.0.1:${INFRA_API_PUBLISHED_PORT:-4000}:4000`        | Waits for `postgres`/`ai`/`valkey` healthy + `migrate` completed                                                                                                                                               |
| `worker`     | `prod`          | Internal only (`:4100`)                                   | Same image as `api` (`node dist/worker.js`), waits for same deps                                                                                                                                               |
| `web`        | `web`           | `${INFRA_WEB_PUBLISHED_PORT:-3000}:3000`                  | Standalone Next.js (`WEB_BUILD_STANDALONE=true`), waits for `api` healthy                                                                                                                                      |
| `prometheus` | `observability` | `127.0.0.1:${INFRA_PROMETHEUS_PUBLISHED_PORT:-9090}:9090` | Scrapes `api`, `worker`, `ai` (uses secret `ai_service_api_key`)                                                                                                                                               |
| `grafana`    | `observability` | `127.0.0.1:${INFRA_GRAFANA_PUBLISHED_PORT:-3001}:3000`    | Provisioned Prometheus datasource + `HireSense Production Overview` dashboard                                                                                                                                  |

Validate Compose invariants after any `compose.example.yml` edit:

```bash
pnpm ops:validate:compose
pnpm ops:validate:image-pins
```

## 2. Host Production Processes

```bash
pnpm prisma:migrate   # apply pending migrations before starting newer API/worker
pnpm build            # types → api → ai → web
pnpm start            # runs web (:3000), api (:4000), worker (:4100), ai (:8000) with NODE_ENV=production
```

- Individual commands: `pnpm start:web`, `pnpm start:api`, `pnpm start:worker`, `pnpm start:ai`. Build/start never run migrations, seeds, or Compose automatically.
- **Stop web before rebuilding**: Rebuilding `apps/web/.next` underneath a running `next start` causes stale-chunk 500s and hung loads. Changes to `NEXT_PUBLIC_*` or `WEB_API_INTERNAL_URL` require `pnpm build:web`.
- **Host + Reverse Proxy / Cloudflare Tunnel**: Set `NEXT_PUBLIC_API_URL=` (empty), `WEB_API_INTERNAL_URL=http://127.0.0.1:4000`, and `API_CORS_ALLOWED_ORIGINS` to the real browser origins. Keep cookies host-only; never cache `/api/*` at the CDN.
- **Dev endpoints**: Any `NODE_ENV` other than `development`/`test` (production, staging, unset) always disables `/api/auth/dev-accounts` (API) and the FastAPI `/docs`, `/redoc`, `/openapi.json`, whatever `API_DISABLE_DEV_ENDPOINTS` says; the production Compose default is `true`. In development/test set `API_DISABLE_DEV_ENDPOINTS=true` before exposing a deployment. Existing demo accounts in a database are never changed or removed by configuration: the owner must reconcile and revoke any `*@hiresense.life` demo identity through the admin process (do not try logging in to check).
- **Database and Valkey wiring**: Compose passes `BACKEND_DATABASE_HOST/PORT/USER/PASSWORD/NAME/SCHEMA` to `migrate`, `api` and `worker` (no credential-bearing URI; the resolver encodes reserved characters once). An explicit `DATABASE_URL` takes precedence. `BACKEND_VALKEY_TLS` is empty by default so a `rediss://` `BACKEND_VALKEY_URL` is TLS; `redis://` plus `BACKEND_VALKEY_TLS=true` still upgrades to TLS; `rediss://` plus `false` fails startup. With an external Valkey, delete `BACKEND_VALKEY_HOST`/`BACKEND_VALKEY_PORT` from the backend block in `compose.yml` so the URL (or `backend.valkey.*`) decides the port. Pin remote model revisions with `BACKEND_AI_LLM_API_REVISION` / `BACKEND_AI_EMBEDDING_API_REVISION` (shared by API and worker; a different revision changes the run/cache identity).

## 3. Feature Toggles: Notifications, Web Push & Realtime

### Notifications & Web Push (Default Off)

In-app notifications materialize inside the source PostgreSQL transaction; external email (Resend) and Web Push (VAPID) run on BullMQ queue `notifications-v1`:

- `BACKEND_NOTIFICATIONS_ENABLED=false` (master toggle)
- `BACKEND_NOTIFICATIONS_EMAIL_ENABLED=false`, `BACKEND_EMAIL_RESEND_API_KEY`, `BACKEND_EMAIL_FROM`, `BACKEND_EMAIL_WEB_PUBLIC_URL`
- `BACKEND_PUSH_ENABLED=false`, `BACKEND_PUSH_VAPID_PUBLIC_KEY`, `BACKEND_PUSH_VAPID_PRIVATE_KEY`, `BACKEND_PUSH_VAPID_SUBJECT`
- `WORKER_NOTIFICATIONS_CONCURRENCY=10`, `WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS=5000`
- Missing/disabled channels report `CONFIG_DISABLED`, `PUSH_NOT_CONFIGURED`, or `EMAIL_NOT_CONFIGURED` without breaking auth or in-app notifications. Monitor at `/admin/notifications/operations`.

### Data Retention (Worker, Default On)

The worker purges expired operational rows once a day (first run one minute after start), in batches of `WORKER_RETENTION_BATCH_SIZE` (max `WORKER_RETENTION_MAX_BATCHES` batches per target per run, so a backlog drains over several runs). Deletes are idempotent, so several worker replicas are safe. Counter: `hiresense_retention_deleted_total{target}`.

| Target                                                                       | Removed when                                                                             | Setting                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------- |
| `auth_sessions`                                                              | expired or revoked longer than N days ago (and no push delivery history references them) | `WORKER_RETENTION_AUTH_SESSION_DAYS=30` |
| `auth_tokens`                                                                | consumed or expired longer than N days ago                                               | `WORKER_RETENTION_AUTH_TOKEN_DAYS=7`    |
| `notification_deliveries`, `notification_events` (and their `notifications`) | terminal state (`SUCCEEDED`/`FAILED`/`SKIPPED`) older than N days                        | `WORKER_RETENTION_NOTIFICATION_DAYS=90` |
| `embedding_records`                                                          | superseded longer than N days ago                                                        | `WORKER_RETENTION_EMBEDDING_DAYS=30`    |
| `file_objects`                                                               | still `UPLOADING` after N hours; the stored object is deleted first                      | `WORKER_RETENTION_UPLOAD_HOURS=24`      |
| `audit_events`                                                               | older than N days; **off by default** (`0` keeps audit events forever)                   | `WORKER_RETENTION_AUDIT_DAYS=0`         |

`WORKER_RETENTION_ENABLED=false` disables the job; `WORKER_RETENTION_INTERVAL_MS` (default 24 h) sets the cadence.

### Realtime WebSocket Invalidation (Default Off)

1. Set `BACKEND_REALTIME_ENABLED=true` with matching `BACKEND_QUEUE_PREFIX`.
2. Set build-time `NEXT_PUBLIC_REALTIME_URL=wss://<host>/api/realtime/ws` and rebuild web (production rejects non-`wss:`).
3. Configure reverse proxy to forward `Upgrade`/`Connection` on `/api/realtime/ws` directly to API (Next.js `/api` rewrite is not used for WebSocket upgrades).
4. Include web origins in `API_CORS_ALLOWED_ORIGINS`.

- If Valkey is down, ticket endpoints return `503 REALTIME_UNAVAILABLE`, open sockets close with `1013`, and the UI falls back to polling (no in-memory bus fallback). Close codes: `4401` (re-auth), `4403` (session ended), `4429` (limit), `1013` (retry/fallback). Metrics: `hiresense_realtime_connections`, `hiresense_realtime_events_total`, `hiresense_realtime_denied_total`.

## 4. Health, Metrics & Alerts

| Service          | Liveness          | Readiness                                                    | Metrics                                          |
| ---------------- | ----------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| API (`:4000`)    | `GET /api/health` | `GET /api/health/ready` (PG + AI + Valkey)                   | `GET /api/metrics` (Bearer `AI_SERVICE_API_KEY`) |
| Worker (`:4100`) | `GET /health`     | `GET /health/ready` (PG + AI + Valkey + notifications queue) | `GET /metrics`                                   |
| AI (`:8000`)     | `GET /health`     | `GET /ready[?capabilities=...]` (Bearer)                     | `GET /metrics` (Bearer)                          |

Prometheus (`deploy/prometheus/prometheus.yml`, `rules.yml`, 15s interval) alerts on: `HireSenseApiErrorRateHigh` (>5% 5xx over 5m), `HireSenseQueueOldestJobAge` (>300s for 5m), `HireSenseWorkerDown`, and `HireSenseApiDown`. Correlate structured logs across API and AI via `x-request-id`.

### Worker event-loop lag and BullMQ lock tuning

Both API and worker `/metrics` expose `hiresense_event_loop_delay_seconds{stat="mean|p50|p99|max"}`, the event-loop delay observed since the previous scrape (the window resets on each scrape; no series is emitted until samples exist). Sustained `p99` above ~1s or `max` approaching the lock duration means CPU-bound work in the worker is starving BullMQ lock renewals, so jobs may be flagged stalled and re-run (visible as `hiresense_worker_job_retries_total` growth or duplicate `worker_job_started` logs for one job).

`BACKEND_QUEUE_LOCK_DURATION_MS` (default `30000`, 5000–3600000) is the BullMQ job lock; `BACKEND_QUEUE_STALLED_INTERVAL_MS` (default `30000`, 5000–3600000) is how often stalled jobs are checked. Raise the lock duration (e.g. 60000–120000) only when event-loop `max` regularly nears 30s and the blocking work cannot be moved off the loop; a higher value delays recovery of jobs from a crashed worker by the same amount. Keep the stalled interval at or below the lock duration. Restart the worker after changing either value.

## 5. Failure Modes & Recovery

- **Never run `docker compose down -v` or flush Valkey in production.**
- **Valkey / Worker outage**: API readiness becomes `not_ready` when Valkey is down; API/web do not depend on worker liveness. After restart, `QueueReconcilerService` scans PostgreSQL, resets stale `PROCESSING` runs (attempt spent and reset to `PENDING` in one locked transaction by recovery; `COALESCE(heartbeat_at, started_at, created_at)` older than `BACKEND_AI_STALE_RUN_AFTER_MS`; a run with a live heartbeat is never taken over), repairs missing/foreign `current_match_run_id` pointers from existing `SUCCEEDED` runs, and re-enqueues `PENDING` runs without losing canonical state. Rolling out claim fencing: apply the additive migration, stop/drain the old worker, then start the new one (a legacy `PROCESSING` row without heartbeat is judged by `started_at`/`created_at`).
- **Dead-letter inspection**: Monitor `hiresense_queue_dead_letter_jobs` or inspect Valkey sorted set `hiresense:ai-workloads:failed` (`valkey-cli zrange "hiresense:ai-workloads:failed" 0 -1 WITHSCORES`). Re-trigger through owner flows or admin `POST /api/admin/ai-runs/:type/:runId/retry`.
- **AI model cache recovery**: Never purge `hiresense_ai_model_cache` for config/CUDA/network/license errors. Only if logs confirm cache corruption: stop `ai`, `docker volume rm hiresense_ai_model_cache`, and start `ai` to re-download pinned revisions.
- **Lazy OCR**: With `AI_OCR_ENABLED=true` and `AI_OCR_EAGER_LOAD=false`, concurrent requests during first load get `503 OCR_RUNTIME_LOADING` (retried by worker). Initialization failure is terminal until `ai` restart.

## 6. Backup, Restore & Migration Rollback

- **Dev round-trip validation** (non-destructive temp DB): `pnpm ops:validate:postgres-backup`.
- **Backups (`tools/ops/backup-postgres.sh`)**: Requires `OPS_BACKUP_DIR` (absolute, resolving **outside** the checkout; runs with `umask 077` and needs `sha256sum`/`shasum`). It writes the dump, `.schema.sql` and `.sha256` under temporary names in that directory and publishes the final names only after all three succeeded (checksum last), so a failure never leaves a partial backup or prints success. Sources: `OPS_BACKUP_SOURCE=local` (default; the Compose `postgres` of one explicit selection: `OPS_COMPOSE_CONFIG_FILE` = the `config.yml` used to deploy (compose runs through the launcher with it), optional `OPS_COMPOSE_PROJECT`, against the repository `compose.yml`; needs `node`) or `external` (`PGHOST`/`PGPORT`/`PGUSER`/`PGDATABASE`/`PGPASSWORD`, host `pg_dump`, never Docker). Always back up the object-store bucket prefixes (`resumes/`, `avatars/`, `resume-profiles/`, `company-assets/`) at the same point in time — PostgreSQL holds only pointer rows and SHA-256 hashes for `resume-profiles`.
- **Restore into a new database (`tools/ops/restore-postgres.sh`)**: It never drops, renames or overwrites a database. Requires `OPS_BACKUP_RESTORE_CONFIRM=YES`, the `.sha256` sidecar (mandatory, verified), a readable archive (`pg_restore --list`), and `OPS_RESTORE_DATABASE` — a database that does not exist yet, ASCII lowercase letters/digits/underscore, at most 63 bytes, prefixed `hiresense_restore_`, different from the source (`createdb` fails if it exists; it is never reused). It creates that database, runs `pg_restore --exit-on-error`, verifies table/migration counts, applies `prisma migrate deploy` to it (local: the Compose `migrate` service with `BACKEND_DATABASE_NAME` overridden; external: `DATABASE_URL` with the connection's `sslmode`/`sslrootcert`/`sslcert`/`sslkey`), then in one transaction revokes every session and web-push subscription and skips pending push deliveries in the new database. If any step fails it reports that the staging database is not usable and exits non-zero; nothing is deleted — re-run with a new name. The same Compose selection variables as backup apply in local mode.
- **Cutover (owner decision, separate from restore)**: verify the object-store snapshot, stop `api`/`worker`, point `DATABASE_URL` (or `INFRA_POSTGRES_DB`/`BACKEND_DATABASE_NAME`) explicitly at the restored database, start the services. The previous database stays untouched as the rollback. The tools never restart anything.

```bash
docker compose --profile prod stop api worker
OPS_BACKUP_RESTORE_CONFIRM=YES OPS_RESTORE_DATABASE=hiresense_restore_20261127 \
  OPS_COMPOSE_CONFIG_FILE=/etc/hiresense/config.yml \
  ./tools/ops/restore-postgres.sh /var/backups/hiresense/<file>.dump
# then, after verification, repoint the stack at hiresense_restore_20261127 and start api worker
```

- **Failed migrations**: Never run `prisma migrate reset` in production. If PostgreSQL rolled back cleanly, fix the migration and use `prisma migrate resolve --rolled-back <name>` after verifying DB state; if partial/destructive, restore the pre-deploy backup to an isolated DB and switch during a maintenance window.
- **Incident escalation bundle**: Capture UTC timestamp, `x-request-id`, container/service name, route/operation, HTTP/error code, aggregate metrics, image/git revision, and migration/model revision. Never attach raw CVs, tokens, cookies, credentials, or embeddings.
