# HireSense Operations Runbook

This runbook covers the current Docker-first production architecture. Valkey/worker procedures remain deferred until P8 is activated.

## Health and observability

Use these endpoints for diagnosis without exposing application data:

- API liveness: `GET /api/health` -> `{"status":"ok"}`.
- API readiness: `GET /api/health/ready` -> `ready` only when PostgreSQL and FastAPI are reachable.
- API metrics: `GET /api/metrics`.
- AI liveness: `GET /health`.
- AI readiness: `GET /ready`.
- AI metrics: `GET /metrics`.

Request IDs are propagated from NestJS to FastAPI and echoed in responses. Use the request ID to correlate structured logs before inspecting lower-level dependencies.

## First-response triage

1. Check container state and health: `docker compose --profile prod ps`.
2. Check API readiness and AI readiness.
3. Inspect API request error/latency metrics and AI parser/model metrics.
4. Check final Discord provider failure metrics before assuming storage is down; successful retries are intentionally not counted as failures.
5. If a Resume Parsing or Job Intelligence run is stuck, retry through the existing owner-authorized workflow. Runs older than `AI_STALE_RUN_AFTER_MS` are automatically marked `AI_RUN_STALE` and replaced under the normal source/job lock.

## Container restart and persistent state

Production services use `restart: unless-stopped`. API waits for healthy PostgreSQL + AI, and web waits for healthy API. PostgreSQL data and Hugging Face model cache use named volumes.

Validate the rendered Compose invariants after Compose changes:

```bash
pnpm ops:validate:compose
```

Normal service restart does not delete PostgreSQL data or model cache:

```bash
docker compose --profile prod restart ai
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
2. Run `pnpm prisma:migrate` (`prisma migrate deploy`).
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
- AI unavailable or over timeout: NestJS surfaces stable `AI_UNAVAILABLE` / `AI_TIMEOUT`; AI processing runs fail explicitly rather than substituting fabricated output.
- Discord storage provider: operations retry across configured bots; only final failures are counted in provider metrics.
- Valkey: not yet part of the active runtime; add readiness/recovery procedures when P8 is activated.

## Escalation data to capture

Capture the minimum operational evidence needed to reproduce the failure: UTC timestamp, request ID, service/container name, route/operation, HTTP/error code, relevant aggregate metric values, active application/image revision, and migration/model revision. Do not paste raw CV text, tokens, cookies, credentials, embeddings, or other candidate PII into incident logs.
