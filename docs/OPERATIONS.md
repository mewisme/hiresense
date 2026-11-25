# Operations Runbook

Covers Docker Compose deployments, host production processes, observability, notifications/realtime operations, backup/restore, migrations, and incident triage. PostgreSQL is canonical for all durable state; Valkey is recoverable delivery/coordination state only.

## 1. Docker Compose Deployment

Copy `.env.production.example` to a deployment-only env file outside Git (restricted permissions). Runtime secrets are never passed as image build arguments.

```bash
# CPU deployment (postgres, valkey, ai, migrate, api, worker)
docker compose --env-file .env.production --profile prod up -d --build

# NVIDIA GPU deployment (CUDA 13.2 AI image + eager CUDA/float16 embeddings)
docker compose --env-file .env.production -f compose.yaml -f compose.gpu.yaml --profile prod up -d --build

# Include containerized web and/or Prometheus + Grafana observability
docker compose --env-file .env.production --profile prod --profile web --profile observability up -d --build

# External managed PostgreSQL + Valkey (disables local postgres/valkey containers)
docker compose --env-file .env.production -f compose.yaml -f compose.external-data.yaml --profile prod up -d --build
```

### Service & Profile Topology (`compose.yaml`)

| Service      | Profiles        | Port Publishing                                           | Dependencies & Notes                                                                                |
| ------------ | --------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `postgres`   | `dev`, `prod`   | Dev overlay only (`127.0.0.1:5432`)                       | `pgvector/pgvector:pg18-trixie` (`@sha256`), volume `postgres_data`                                 |
| `valkey`     | `dev`, `prod`   | Dev overlay only (`127.0.0.1:6379`)                       | `valkey/valkey:9.1.2-alpine` (`@sha256`), AOF (`everysec`), `noeviction`, volume `valkey_data`      |
| `migrate`    | `prod`          | None                                                      | One-shot `prisma migrate deploy` (`restart: 'no'`), waits for `postgres` healthy                    |
| `ai`         | `prod`          | Internal only (`:8000`)                                   | Volume `ai_model_cache:/models`, healthcheck `GET /ready` (grace `INFRA_AI_HEALTH_START_PERIOD=5m`) |
| `api`        | `prod`          | `127.0.0.1:${INFRA_API_PUBLISHED_PORT:-4000}:4000`        | Waits for `postgres`/`ai`/`valkey` healthy + `migrate` completed                                    |
| `worker`     | `prod`          | Internal only (`:4100`)                                   | Same image as `api` (`node dist/worker.js`), waits for same deps                                    |
| `web`        | `web`           | `${INFRA_WEB_PUBLISHED_PORT:-3000}:3000`                  | Standalone Next.js (`WEB_BUILD_STANDALONE=true`), waits for `api` healthy                           |
| `prometheus` | `observability` | `127.0.0.1:${INFRA_PROMETHEUS_PUBLISHED_PORT:-9090}:9090` | Scrapes `api`, `worker`, `ai` (uses secret `ai_service_api_key`)                                    |
| `grafana`    | `observability` | `127.0.0.1:${INFRA_GRAFANA_PUBLISHED_PORT:-3001}:3000`    | Provisioned Prometheus datasource + `HireSense Production Overview` dashboard                       |

Validate Compose invariants after any overlay edit:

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
- **Dev endpoints**: Set `API_DISABLE_DEV_ENDPOINTS=true` before exposing any deployment publicly (forwarded to both API and AI scopes to disable `/api/auth/dev-accounts` and FastAPI `/docs`, `/redoc`, `/openapi.json`).

## 3. Feature Toggles: Notifications, Web Push & Realtime

### Notifications & Web Push (Default Off)

In-app notifications materialize inside the source PostgreSQL transaction; external email (Resend) and Web Push (VAPID) run on BullMQ queue `notifications-v1`:

- `BACKEND_NOTIFICATIONS_ENABLED=false` (master toggle)
- `BACKEND_NOTIFICATIONS_EMAIL_ENABLED=false`, `BACKEND_EMAIL_RESEND_API_KEY`, `BACKEND_EMAIL_FROM`, `BACKEND_EMAIL_WEB_PUBLIC_URL`
- `BACKEND_PUSH_ENABLED=false`, `BACKEND_PUSH_VAPID_PUBLIC_KEY`, `BACKEND_PUSH_VAPID_PRIVATE_KEY`, `BACKEND_PUSH_VAPID_SUBJECT`
- `WORKER_NOTIFICATIONS_CONCURRENCY=10`, `WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS=5000`
- Missing/disabled channels report `CONFIG_DISABLED`, `PUSH_NOT_CONFIGURED`, or `EMAIL_NOT_CONFIGURED` without breaking auth or in-app notifications. Monitor at `/admin/notifications/operations`.

### Realtime WebSocket Invalidation (Default Off)

1. Set `BACKEND_REALTIME_ENABLED=true` with matching `BACKEND_QUEUE_PREFIX`.
2. Set build-time `NEXT_PUBLIC_REALTIME_URL=wss://<host>/api/realtime/ws` and rebuild web (production rejects non-`wss:`).
3. Configure reverse proxy to forward `Upgrade`/`Connection` on `/api/realtime/ws` directly to API (Next.js `/api` rewrite is not used for WebSocket upgrades).
4. Include web origins in `API_CORS_ALLOWED_ORIGINS`.

- If Valkey is down, ticket endpoints return `503 REALTIME_UNAVAILABLE`, open sockets close with `1013`, and the UI falls back to polling (no in-memory bus fallback). Close codes: `4401` (re-auth), `4403` (session ended), `4429` (limit), `1013` (retry/fallback). Metrics: `hiresense_realtime_connections`, `hiresense_realtime_events_total`, `hiresense_realtime_denied_total`.

## 4. Health, Metrics & Alerts

| Service          | Liveness          | Readiness                                                    | Metrics                 |
| ---------------- | ----------------- | ------------------------------------------------------------ | ----------------------- |
| API (`:4000`)    | `GET /api/health` | `GET /api/health/ready` (PG + AI + Valkey)                   | `GET /api/metrics`      |
| Worker (`:4100`) | `GET /health`     | `GET /health/ready` (PG + AI + Valkey + notifications queue) | `GET /metrics`          |
| AI (`:8000`)     | `GET /health`     | `GET /ready[?capabilities=...]` (Bearer)                     | `GET /metrics` (Bearer) |

Prometheus (`deploy/prometheus/prometheus.yml`, `rules.yml`, 15s interval) alerts on: `HireSenseApiErrorRateHigh` (>5% 5xx over 5m), `HireSenseQueueOldestJobAge` (>300s for 5m), `HireSenseWorkerDown`, and `HireSenseApiDown`. Correlate structured logs across API and AI via `x-request-id`.

## 5. Failure Modes & Recovery

- **Never run `docker compose down -v` or flush Valkey in production.**
- **Valkey / Worker outage**: API readiness becomes `not_ready` when Valkey is down; API/web do not depend on worker liveness. After restart, `QueueReconcilerService` scans PostgreSQL, resets stale `PROCESSING` runs (> `BACKEND_AI_STALE_RUN_AFTER_MS`), and re-enqueues `PENDING` runs without losing canonical state.
- **Dead-letter inspection**: Monitor `hiresense_queue_dead_letter_jobs` or inspect Valkey sorted set `hiresense:ai-workloads:failed` (`valkey-cli zrange "hiresense:ai-workloads:failed" 0 -1 WITHSCORES`). Re-trigger through owner flows or admin `POST /api/admin/ai-runs/:type/:runId/retry`.
- **AI model cache recovery**: Never purge `hiresense_ai_model_cache` for config/CUDA/network/license errors. Only if logs confirm cache corruption: stop `ai`, `docker volume rm hiresense_ai_model_cache`, and start `ai` to re-download pinned revisions.
- **Lazy OCR**: With `AI_OCR_ENABLED=true` and `AI_OCR_EAGER_LOAD=false`, concurrent requests during first load get `503 OCR_RUNTIME_LOADING` (retried by worker). Initialization failure is terminal until `ai` restart.

## 6. Backup, Restore & Migration Rollback

- **Dev round-trip validation** (non-destructive temp DB): `pnpm ops:validate:postgres-backup`.
- **Backups (`tools/ops/backup-postgres.sh`)**: Writes `.dump` (custom format), `.schema.sql`, and `.sha256`. Supports `OPS_BACKUP_SOURCE=local` (Compose `postgres`) or `external` (`PGHOST`/`PGPORT`/`PGUSER`/`PGDATABASE`/`PGPASSWORD`). Always back up the object-store bucket prefixes (`resumes/`, `avatars/`, `resume-profiles/`, `company-assets/`) at the same point in time — PostgreSQL holds only pointer rows and SHA-256 hashes for `resume-profiles`.
- **Cold restore (`tools/ops/restore-postgres.sh`)**: Requires `OPS_BACKUP_RESTORE_CONFIRM=YES`, validates `.sha256` and archive before dropping, runs `pg_restore --exit-on-error`, verifies table/migration counts, and applies `prisma migrate deploy` against that exact target:

```bash
docker compose --profile prod stop api worker
OPS_BACKUP_RESTORE_CONFIRM=YES ./tools/ops/restore-postgres.sh /var/backups/hiresense/<file>.dump
docker compose --profile prod up -d api worker
```

- **Failed migrations**: Never run `prisma migrate reset` in production. If PostgreSQL rolled back cleanly, fix the migration and use `prisma migrate resolve --rolled-back <name>` after verifying DB state; if partial/destructive, restore the pre-deploy backup to an isolated DB and switch during a maintenance window.
- **Incident escalation bundle**: Capture UTC timestamp, `x-request-id`, container/service name, route/operation, HTTP/error code, aggregate metrics, image/git revision, and migration/model revision. Never attach raw CVs, tokens, cookies, credentials, or embeddings.
