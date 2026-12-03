# Development Guide

## Prerequisites

- **Node.js 24** and **pnpm 12.4.1** (`packageManager` in root `package.json`; do not use npm, Yarn, or Bun).
- **Docker** with Docker Compose (runs PostgreSQL 18 + pgvector and Valkey 9 locally).
- **Python 3.14+** and **uv 0.12.7** (for `apps/ai`).

## Configuration (`config.yml`)

Root scripts run through `scripts/run-scoped-env.mjs <scope>`, which loads configuration from the repository root and injects only variables allowed for that process scope. `config.yml` is the **only** configuration file: the project has no `.env`, no `.env*.example` and no `--env-file` option, and the launcher never reads one. NestJS (`ignoreEnvFile: true`), FastAPI, and Next.js do not read `config.yml` directly; they only see the scoped variables the launcher injects (do not create `apps/web/.env*`: Next.js would auto-load it behind the launcher's back).

### Precedence & Files

1. Copy `config.example.yml` to `config.yml` (for a deployment apply the `# prod:` values noted beside each key) (gitignored; use `--config <path>` to point the launcher at another file). Keys are camelCase groups; the comments name the environment variable each key feeds.
2. Populate distinct strong secrets (≥32 UTF-8 bytes) for `api.auth.jwt.accessSecret` and `api.auth.jwt.refreshSecret` (and `serviceAuth.apiKey`; the AI service fails closed without it unless `serviceAuth.allowUnauthenticated: true` is set for local development).
3. Resolution order per variable: **`config.yml` > inherited `process.env`**. A missing file is fine for CI and containers, whose Compose `environment` already carries the values. A key set to `null` (or missing) leaves the variable unset; `''` sets it empty.
4. `scripts/config-schema.mjs` defines the exact camelCase YAML schema mapped to every environment variable. `config.example.yml` lists only required and dev-specific keys (omitted keys use the service defaults), and `pnpm test:env` checks that it only uses schema keys. Unknown YAML keys fail fast. Compose comes from `compose.yml`, your gitignored copy of `compose.example.yml` (`cp compose.example.yml compose.yml`).

### Scopes

| Scope      | Allowed prefixes / exact variables                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`      | `API_*`, `BACKEND_*`, `DATABASE_URL`, `AI_SERVICE_API_KEY`, `NODE_ENV`, `PORT`, `JEST_WORKER_ID`                                                                                                                       |
| `worker`   | `WORKER_*`, `BACKEND_*`, `DATABASE_URL`, `AI_SERVICE_API_KEY`, `NODE_ENV`, `JEST_WORKER_ID`                                                                                                                            |
| `ai`       | `AI_*`, `HF_*`, `HUGGINGFACE_*`, `HUGGING_FACE_*`, `CUDA_*`, `NVIDIA_*`, `TORCH_*`, `PYTORCH_*`, `TRANSFORMERS_*`, `UV_*`, `PYTHON*`, `NODE_ENV`, `VIRTUAL_ENV`, `TOKENIZERS_PARALLELISM`, `API_DISABLE_DEV_ENDPOINTS` |
| `web`      | `WEB_*`, `NEXT_PUBLIC_*`, `VERCEL_*`, `NODE_ENV`, `PORT`, `HOSTNAME`, `VERCEL`, `NEXT_RUNTIME`, `NEXT_TELEMETRY_DISABLED`                                                                                              |
| `database` | `BACKEND_DATABASE_*`, `DATABASE_URL`, `NODE_ENV`                                                                                                                                                                       |
| `ops`      | `OPS_*`, `BACKEND_*`, `INFRA_POSTGRES_*`, `PG*`, `DOCKER_*`, `DATABASE_URL`, `AI_SERVICE_API_KEY`, `NODE_ENV` _(strips `BACKEND_EMAIL_*`, `BACKEND_PUSH_*`, `BACKEND_SYSTEMONE_*`, `BACKEND_AI_*_API_KEY`)_            |
| `compose`  | `INFRA_*`, `API_*`, `WORKER_*`, `AI_*`, `WEB_*`, `BACKEND_*`, `NEXT_PUBLIC_*`, `COMPOSE_*`, `DOCKER_*`, `GF_*`, `DATABASE_URL`, `NODE_ENV`, `HF_HOME`, `HUGGINGFACE_HUB_CACHE`                                         |

- Add new variables to a matching prefix and update `scripts/config-schema.mjs`, and `config.example.yml` (one schema leaf per variable).
- Direct package commands (`pnpm --filter ...`) bypass `run-scoped-env.mjs` and require explicit process environment variables (e.g. `DATABASE_URL`).

## Local Setup & Commands

Run all commands from the repository root:

```bash
# 1. Install JS/TS workspace dependencies
pnpm install --frozen-lockfile

# 2. Start local PostgreSQL + Valkey + CLIProxyAPI containers (127.0.0.1:5432, :6379, :8317)
#    (set INFRA_CLIPROXY_API_KEY first; then `pnpm cliproxy:login` once for Codex OAuth, see AI_SYSTEM.md §7)
pnpm compose:dev

# 3. Generate Prisma client and apply migrations
pnpm prisma:generate
pnpm prisma:migrate

# 4. Seed demo accounts, canonical skills, and market dataset (dev/staging DB only)
pnpm prisma:seed

# 5. Start all four processes (web :3000, api :4000, worker :4100, ai :8000)
pnpm dev
```

### Common Root Scripts

| Category   | Commands                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Infra      | `pnpm compose:dev`, `pnpm compose:dev:down`, `pnpm compose:prod`, `pnpm compose:prod:down`                                            |
| Dev        | `pnpm dev:all` (infra + apps), `pnpm dev`, `pnpm dev:web`, `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:ai`, `pnpm dev:ai:cpu`        |
| Build      | `pnpm build` (types → api → ai → web), `pnpm build:api`, `pnpm build:ai`, `pnpm build:web`                                            |
| Host prod  | `pnpm start`, `pnpm start:web`, `pnpm start:api`, `pnpm start:worker`, `pnpm start:ai`                                                |
| Database   | `pnpm prisma:generate`, `pnpm prisma:migrate` (`migrate deploy`), `pnpm prisma:migrate:dev`, `pnpm prisma:studio`, `pnpm prisma:seed` |
| Quality    | `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm format`, `pnpm test`, `pnpm test:node`, `pnpm test:env`                     |
| Security   | `pnpm security:audit`, `pnpm security:audit:node`, `pnpm security:audit:ai`                                                           |
| Validators | `pnpm ops:validate:compose`, `pnpm ops:validate:ai-accelerators`, `pnpm ops:validate:image-pins`, `pnpm ops:validate:postgres-backup` |
| Pre-commit | `pnpm precommit:install`, `pnpm precommit:run`, `pnpm precommit:update`                                                               |

### Important Caveats

- **AI extras (`cuda` vs `cpu`)**: `apps/ai` has mutually exclusive `cuda` (CUDA 13.2, `torch==2.13.0`, `torchvision==0.28.0`) and `cpu` extras. Host `pnpm dev:ai` and `pnpm build:ai` default to `--extra cuda` (with runtime CPU fallback); use `pnpm dev:ai:cpu` on CPU-only machines.
- **Formatting width**: Root `.prettierrc.json` uses `printWidth: 100`, while `apps/api/.prettierrc` overrides it to Prettier's default `80`. Always validate with `pnpm format:check`.
- **Recursive scripts**: `pnpm lint` (`pnpm -r --if-present lint`) stops at the first failing package; run `pnpm --filter @hiresense/web lint` or `pnpm --filter @hiresense/api lint` directly when diagnosing.
- **Rebuild safety**: Stop a running host web process before running `pnpm build:web` to avoid stale `.next` chunk manifests.
- **Destructive commands**: Never run `pnpm prisma:migrate:reset` or `pnpm prisma:seed` against a shared or production database.

## Ports

| Service    | Default Port | Binding (local dev)             |
| ---------- | -----------: | ------------------------------- |
| Web        |       `3000` | host                            |
| API        |       `4000` | host                            |
| Worker     |       `4100` | `0.0.0.0` (health/metrics only) |
| AI Service |       `8000` | `127.0.0.1`                     |
| PostgreSQL |       `5432` | `127.0.0.1` (Compose dev)       |
| Valkey     |       `6379` | `127.0.0.1` (Compose dev)       |

## Seeding & Demo Accounts

`apps/api/prisma.config.ts` delegates `pnpm prisma:seed` to `@hiresense/seed`, which runs `apps/api/prisma/seed.ts` plus market job import (from `data/seed/market/jobs.json` when present).

Demo identities have a known password, so every path that creates them (`apps/api/prisma/seed.ts`, `apps/api/prisma/qa-admin.ts`, the market import in `tools/seed`) first calls `assertDemoSeedAllowed` (`apps/api/src/config/demo-seed-guard.ts`) and fails **before any database write** unless all hold: `NODE_ENV` is not `production`, the effective database URL (after `resolveDatabaseUrl`) has a loopback host (`localhost`, `127.0.0.0/8`, `::1`) and a database name starting with `hiresense_dev` or `hiresense_test`, and `OPS_SEED_ALLOW_DEMO=YES`. Failures name only host and database, never credentials; there is no production override. The `config.example.yml` development database is therefore `hiresense_dev`. Seeding creates missing accounts (active, `emailVerifiedAt` set) and reuses an existing one **only** when it is active, not deleted and already has the expected role; it never writes password, status or role of an existing account and stops the seed otherwise. The market import also never revives imported jobs that are `CLOSED`, `PAUSED`, `SUSPENDED`, `ARCHIVED` or deleted: a changed source hash writes no version or pin for them.

`apps/api/prisma/seed.ts` is idempotent for local/dev databases (accounts as above):

| Email                      | Password       | Role        | Seeded State                                                                  |
| -------------------------- | -------------- | ----------- | ----------------------------------------------------------------------------- |
| `admin@hiresense.life`     | `Password123!` | `ADMIN`     | Global admin account                                                          |
| `recruiter@hiresense.life` | `Password123!` | `RECRUITER` | `OWNER` of `hiresense-demo` ("HireSense Demo Co"), job `fullstack-engineer`   |
| `candidate@hiresense.life` | `Password123!` | `CANDIDATE` | `An Nguyen`, default `Demo CV` v1 (parsed), `APPLIED` to `fullstack-engineer` |

- `seed.ts` also upserts 324 baseline skills from `apps/api/prisma/skills.data.ts` (batch size `OPS_SEED_BATCH_SIZE`, default `50`) and seeds `FileObject` under `SEED` provider (`BACKEND_STORAGE_SEED_DIR`, default `.local/seed-storage`). The SEED provider only falls back to `apps/api/test/fixtures/demo/cv-an-nguyen.pdf` for the exact locator bucket `demo` / key `fixtures/demo-cv.pdf` (a real file at that path wins); any other missing object is `404`/`exists=false`.
- `GET /api/auth/dev-accounts` exposes the demo login shortcuts only when `NODE_ENV` is `development` or `test` (local `dev:api`/`dev:worker` set it) and `API_DISABLE_DEV_ENDPOINTS` is not `true`; any other `NODE_ENV`, including unset, disables it and also turns on Secure cookies and the email rate limiter.
- Independent DB pool sizes (`API_DATABASE_POOL_MAX`, `WORKER_DATABASE_POOL_MAX`, `OPS_DATABASE_POOL_MAX`, each default `4`) keep API, worker, and QA/seed tools isolated.
