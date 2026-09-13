# HireSense Operations Runbook

This runbook covers the current Docker-first production architecture, including Valkey-backed BullMQ delivery and the dedicated AI worker process. PostgreSQL remains canonical for user-visible AI run state; Valkey is recoverable delivery/coordination state only.

## Production configuration and boot

Copy `.env.production.example` to a deployment-only env file and populate all secrets outside Git. Keep the env file readable only by the deployment account. Images never receive JWT, PostgreSQL, Discord, or other runtime secrets as build arguments.

CPU deployment:

```bash
docker compose --env-file .env.production --profile prod up -d --build
```

NVIDIA GPU deployment:

```bash
docker compose --env-file .env.production -f compose.yaml -f compose.gpu.yaml --profile prod up -d --build
```

The one-shot `migrate` service runs `prisma migrate deploy` after PostgreSQL becomes healthy. API and worker startup wait for that migration service to complete successfully, so schema migration is part of the deployment dependency graph instead of a manual host-runtime step.

`NEXT_PUBLIC_API_URL` is the browser-visible API origin compiled into the web image. `API_INTERNAL_URL=http://api:4000` stays internal to Compose for server-side web requests. Set `CORS_ALLOWED_ORIGINS` to the real browser origin(s); do not use `*` with credentialed production sessions.

## Health and observability

Use these endpoints for diagnosis without exposing application data:

- API liveness: `GET /api/health` -> `{"status":"ok"}`.
- API readiness: `GET /api/health/ready` -> `ready` only when PostgreSQL, FastAPI, and Valkey are reachable.
- API metrics: `GET /api/metrics`.
- AI liveness: `GET /health`.
- AI readiness: `GET /ready`.
- AI metrics: `GET /metrics`.
- Worker liveness: `GET /health` on the internal worker port.
- Worker readiness: `GET /health/ready` -> `ready` only when PostgreSQL, FastAPI, and Valkey are reachable.
- Worker metrics: `GET /metrics` on the internal worker port.

Request IDs are propagated from NestJS to FastAPI and echoed in responses. Use the request ID to correlate structured logs before inspecting lower-level dependencies.

## First-response triage

1. Check container state and health: `docker compose --profile prod ps`.
2. Check API readiness and AI readiness.
3. Inspect API request error/latency metrics, AI parser/model metrics, and worker/queue metrics.
4. Check queue depth, oldest queued-job age, retry count, worker terminal outcomes, and retained dead-letter count before assuming AI itself is down.
5. Check final Discord provider failure metrics before assuming storage is down; successful retries are intentionally not counted as failures.
6. If a Resume Parsing or Job Intelligence run is stuck, first inspect its PostgreSQL run status. The worker reconciler returns stale `PROCESSING` runs older than `AI_STALE_RUN_AFTER_MS` to `PENDING` and reconstructs missing BullMQ delivery from PostgreSQL. A user-triggered reparse/rerun may still replace an already-stale in-flight run under the normal source/job lock.

## Container restart and persistent state

Production services use `restart: unless-stopped`. API waits for healthy PostgreSQL + AI + Valkey, worker waits for the same three dependencies, and web waits for healthy API. PostgreSQL data, Valkey AOF data, and Hugging Face model cache use named volumes. API/web lifecycle does not depend on the worker process being healthy.

Validate the rendered Compose invariants after Compose changes:

```bash
pnpm ops:validate:compose
```

Normal service restart does not delete PostgreSQL data or model cache:

```bash
docker compose --profile prod restart ai
docker compose --profile prod restart valkey
docker compose --profile prod restart worker
docker compose --profile prod restart api
docker compose --profile prod ps
```

Do not use `docker compose down -v` in production unless the explicit goal is to destroy persistent volumes.

## AI model/cache recovery

An embedding load failure sets the runtime to `FAILED` and makes eager readiness fail. A later initialization attempt retries loading, so transient filesystem/network/cache-read failures can recover without fabricating output.

If repeated retries fail:

1. Check `hiresense_ai_embedding_model_load_duration_seconds{result="failure"}` and the AI structured logs.
2. Confirm the model/revision/license/device configuration before touching cache data.
3. Restart only the AI container and recheck `/ready`.
4. If logs specifically indicate cache corruption, stop AI, remove only the model-cache volume, then start AI and allow the pinned model revision to download again:

```bash
docker compose --profile prod stop ai
docker volume rm hiresense_ai_model_cache
docker compose --profile prod up -d ai
```

Never automatically purge the cache on a generic load failure: invalid configuration, unavailable CUDA, licensing errors, and network failures are not cache corruption.

## Valkey and worker recovery

Valkey is configured with AOF persistence (`appendonly yes`, `appendfsync everysec`) and `noeviction`. BullMQ jobs use deterministic IDs derived from the durable PostgreSQL run ID. Resume Parsing and Job Intelligence payloads contain only a version, durable run ID, and optional request ID.

If Valkey or the worker is unavailable:

1. API readiness becomes `not_ready` when Valkey is unavailable, preventing new asynchronous work from being accepted as if it were deliverable. API liveness remains available for diagnostics.
2. A worker outage does not make API/web lifecycle depend on that worker process; already-created PostgreSQL runs remain `PENDING`/`PROCESSING`.
3. Restart Valkey/worker with Compose and inspect worker readiness plus `hiresense_queue_*` / `hiresense_worker_*` metrics.
4. The worker reconciler scans canonical PostgreSQL state, resets stale `PROCESSING` runs to `PENDING`, and idempotently re-enqueues `PENDING` runs. Losing Valkey queue data therefore does not lose the canonical product run/result state.
5. Transient `AI_TIMEOUT` / `AI_UNAVAILABLE` failures return the durable run to `PENDING` and use BullMQ exponential retry/backoff. Malformed, unavailable, or stale source input is terminal and becomes `FAILED` instead of retrying indefinitely.
6. Exhausted/terminal BullMQ jobs are retained as failed jobs for operational inspection. Product retry remains the existing owner-authorized reparse/rerun flow, which creates a new immutable run rather than mutating a historical terminal result.

Do not flush Valkey as a normal retry mechanism. If Valkey must be rebuilt, PostgreSQL is the source used by the reconciler to reconstruct pending delivery.

## PostgreSQL backup/restore validation

The repository includes a non-destructive dev validation that dumps the current Compose PostgreSQL database, restores it into a uniquely named temporary database, compares public-table and completed-migration counts, and drops the temporary database in `finally`:

```bash
pnpm ops:validate:postgres-backup
```

The dev PostgreSQL service must already be running. This validation is not a production backup scheduler and does not replace durable off-host backups.

Before a production migration or other destructive maintenance, create a PostgreSQL custom-format backup and store it outside the database host/volume. Test restores regularly against an isolated database/server.

## Migration deployment and rollback

Production migration path:

1. Create and verify a database backup.
2. Deploy with Compose. The one-shot `migrate` service runs `prisma migrate deploy` before API/worker startup.
3. Verify API readiness and critical read/write paths before completing the deployment.

If a migration fails:

1. Stop further application rollout and inspect Prisma migration status plus PostgreSQL logs.
2. Do **not** run `prisma migrate reset` in production.
3. If PostgreSQL fully rolled back the failed migration and no migration SQL remains applied, fix the migration and use `prisma migrate resolve --rolled-back <migration-name>` only after verifying database state.
4. If non-transactional or manually edited SQL partially applied, do not mark it rolled back until the partial changes have been explicitly reversed with reviewed SQL.
5. If reversal is unsafe or the migration was destructive, restore the pre-deploy backup into an isolated/new database, validate it, then switch the application during a controlled maintenance window.

Prefer forward-fix migrations for already-successful production migrations. Rewriting or deleting an applied migration directory makes environments diverge and is not a rollback strategy.

## Dependency failure behavior

- PostgreSQL unavailable: API readiness fails; liveness remains up for diagnostics.
- AI unavailable or over timeout: synchronous callers receive stable `AI_UNAVAILABLE` / `AI_TIMEOUT`; queued Resume Parsing and Job Intelligence runs use bounded BullMQ retry/backoff and never substitute fabricated output.
- Discord storage provider: operations retry across configured bots; only final failures are counted in provider metrics.
- Valkey unavailable: API and worker readiness fail while liveness stays available; canonical run/result state remains in PostgreSQL and pending delivery is reconstructed by the worker reconciler after recovery.
- Worker unavailable: API/web containers remain independently restartable; queued product runs remain visible in PostgreSQL and are resumed/reconstructed when a worker returns.

## Escalation data to capture

Capture the minimum operational evidence needed to reproduce the failure: UTC timestamp, request ID, service/container name, route/operation, HTTP/error code, relevant aggregate metric values, active application/image revision, and migration/model revision. Do not paste raw CV text, tokens, cookies, credentials, embeddings, or other candidate PII into incident logs.
