# HireSense Production Operations Baseline

Updated: 2026-09-12

HireSense production is Docker-first. Web, API, AI/model inference, PostgreSQL/pgvector, future workers, Valkey, and supporting services run in containers. Production hosts should not require project Node.js, Python, PostgreSQL, Valkey, or model libraries installed directly.

## Health and readiness

Health and readiness have different meanings.

### Liveness

Liveness answers whether the service process is alive enough to respond. It should not fail merely because a downstream dependency is temporarily unavailable.

Current endpoints:

```text
API: GET /api/health
AI:  GET /health
```

### Readiness

Readiness answers whether the service should receive product traffic.

Current endpoints:

```text
API: GET /api/health/ready
AI:  GET /ready
```

API readiness verifies PostgreSQL connectivity. AI readiness is currently equivalent to process readiness because no model is loaded yet. When embedding/model inference is activated, AI readiness should represent whether the configured model runtime is ready to serve requests; liveness must remain independent from model warm-up.

Compose dependency/health gates should use readiness where downstream services require the dependency to be usable.

## Container networking

Cross-container traffic uses Compose service DNS, not host `localhost`:

```text
api -> postgres:5432
api -> ai:8000
```

`NEXT_PUBLIC_API_URL` is browser-visible and therefore must be configured to the externally reachable API origin for the deployment. It is not an internal Docker DNS setting.

## Configuration and secrets

Production configuration is injected through environment/secrets at runtime. Never bake real credentials into images.

Sensitive values include at least:

- JWT secrets;
- Discord/DisCloud bot tokens;
- future SMTP/provider credentials;
- future model-provider credentials when external providers are enabled;
- database passwords outside local development.

Do not commit `.env`, app `.env.local`, credentials, storage state, or model-provider tokens. Docker build context excludes `.env*` at every repository depth.

## Logs

Structured logging is the target baseline for production services. Until a dedicated logging stack is introduced, new logs should still use stable event-oriented messages and avoid raw object dumps containing user data.

Logs must not include:

- raw CV/resume text;
- full JD source when it could contain confidential internal data;
- candidate phone/email unless explicitly required for a narrowly scoped audited operation;
- passwords/password hashes;
- access/refresh tokens;
- Discord/DisCloud tokens;
- cookies/authorization headers;
- browser/session storage;
- full embedding vectors;
- secret configuration values.

Prefer stable IDs, safe status codes, pipeline/model identifiers, timings, sizes, and request IDs.

## Request correlation

Use `x-request-id` as the HTTP correlation header. NestJS-to-FastAPI calls generate one when none is available. Future ingress middleware and background jobs should propagate the same identifier where practical.

A correlation ID must never encode PII or a secret.

## PostgreSQL persistence and recovery

PostgreSQL data uses a persistent Docker volume in the baseline Compose stack.

Before schema-heavy V2 migrations are promoted to production:

1. verify a recent backup exists;
2. verify the backup is restorable in an isolated environment;
3. review destructive/irreversible migration steps;
4. run migrations against a copy/current-shape database and an empty database;
5. document rollback or forward-fix behavior for risky changes.

Production backup cadence/retention depends on actual deployment requirements, but a backup that has never been restored in validation is not considered a proven recovery path.

Do not rely on container filesystem layers for durable database data.

## AI model cache

AI model weights/cache live on a persistent mounted volume (`/models` baseline). Replacing the AI container must not normally redownload model weights.

The cache is reproducible, not canonical product state. If corrupted or lost:

1. stop routing traffic to the affected AI instance;
2. recreate/clear only the model cache as needed;
3. download the configured pinned model/revision again;
4. verify checksum/revision/runtime compatibility where available;
5. warm/load the model;
6. mark readiness healthy only after the configured model can serve inference.

Loss of model cache must not delete PostgreSQL product state or historical AI result metadata.

## GPU deployment

GPU acceleration is optional at the platform level. The Docker GPU override requests NVIDIA GPU access for the AI service. Hosts using it need a working Docker/NVIDIA container runtime path.

CPU-capable operation should remain possible where the selected model/runtime permits it, although latency/throughput may differ materially.

## Restart behavior

Expected baseline:

- web/API/AI containers may be replaced without loss of canonical state;
- PostgreSQL persists through its volume;
- AI model cache persists through its volume;
- future Valkey data is treated according to the feature that uses it and is never the sole copy of canonical product state;
- future workers must be idempotent/recoverable before automatic retries are enabled.

## Production build safety

Images must be buildable without copying local secrets or `.local/` content. Seed/crawler tooling under `tools/seed` and `plans/seed` is outside the production build context and is not part of production startup.

Production images should eventually be pinned by immutable tag/digest in release automation. Local `:local` image names are only the current development/build baseline.
