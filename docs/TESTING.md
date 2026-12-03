# Testing & QA

## Quick Command Matrix

| Suite                 | Command                                                                                      | Dependencies & Notes                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Root default test     | `pnpm test`                                                                                  | Runs `test:env` + API unit tests + AI unit tests (excludes Playwright, API E2E, real-model tests)                                         |
| Node-only tests       | `pnpm test:node`                                                                             | Runs `test:env` + API unit tests (skips `@hiresense/ai`)                                                                                  |
| Env & restore scripts | `pnpm test:env`                                                                              | `node --test scripts/scoped-env.test.mjs scripts/restore-postgres.test.mjs scripts/backup-postgres.test.mjs scripts/email-theme.test.mjs` |
| API unit (191 specs)  | `pnpm --filter @hiresense/api test`                                                          | Jest 30 / `ts-jest`, no DB/Valkey required (requires `pnpm prisma:generate`)                                                              |
| API single unit file  | `pnpm --filter @hiresense/api test --runTestsByPath src/modules/admin/admin.service.spec.ts` | Fast targeted run                                                                                                                         |
| API E2E (8 suites)    | `pnpm --filter @hiresense/api test:e2e --runInBand`                                          | Requires migrated PG + Valkey + explicit disposable DB guards (see below)                                                                 |
| AI unit (13 modules)  | `pnpm --filter @hiresense/ai test:cpu`                                                       | Stdlib `unittest`, deterministic fakes, no real weights (`test` uses `--extra cuda`)                                                      |
| AI real-model tests   | `AI_TEST_REAL_MODELS=1 pnpm --filter @hiresense/ai test:embedding:real:cpu`                  | Downloads/loads real `BAAI/bge-m3` weights                                                                                                |
| Web i18n check        | `pnpm --filter @hiresense/web i18n:check`                                                    | Exact `vi`/`en` key parity + JSX AST untranslated-string check                                                                            |
| Web Playwright suites | See Playwright section below                                                                 | 5 isolated configs across `e2e/`, `stability-e2e/`, `realtime-e2e/`                                                                       |
| Ops validators        | `pnpm ops:validate:{compose,ai-accelerators,image-pins,postgres-backup}`                     | Compose/Docker/uv/PG backup-restore checks                                                                                                |
| Email visual QA       | `pnpm emails:qa`                                                                             | Renders all fixtures, then Chromium checks (light/dark, 320/390/1440px); no DB or provider. See [EMAILS.md](./EMAILS.md)                  |

## 1. API Tests (`apps/api`)

- **Unit tests (`src/**/*.spec.ts`, 191 files)**: Hand-rolled `jest.fn()` Prisma stubs cast as `PrismaService` with `$transaction: (cb) => cb(tx)`. Coverage via `pnpm --filter @hiresense/api test:cov` (no hard threshold).
- **Jest runner**: API scripts run Jest with `node --experimental-vm-modules` because `@react-email/render` loads `react-dom/server` through a native dynamic `import()`. `src/infrastructure/email/email-renderer.spec.ts` renders every fixture with the real renderer.
- **E2E tests (`test/e2e/*.e2e-spec.ts`, 8 suites)**: Mutate data and require real PostgreSQL + Valkey. Destructive/isolated suites refuse to run without explicit disposable DB environment variables (never fall back to the default `DATABASE_URL`):

| Suite                                     | Required Guard Env Var                      | Target Constraint                                                                                 |
| ----------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `app.e2e-spec.ts`                         | Ambient `DATABASE_URL` + Valkey             | Expects AI service absent (`/health` 200, `/health/ready` 503, `/jobs` 200)                       |
| `admin-company-ownership.e2e-spec.ts`     | `HIRESENSE_AUTHZ_TEST_DATABASE_URL`         | Database name matching `hiresense_authz_*`                                                        |
| `core-feature-stability.e2e-spec.ts`      | `CORE_STABILITY_DATABASE_URL`               | Localhost DB matching `coreqa*` (creates/drops UUID scratch DB)                                   |
| `recruitment-notifications.e2e-spec.ts`   | `HIRESENSE_NOTIFICATIONS_TEST_DATABASE_URL` | Loopback DB matching `hiresense_notifications_*`                                                  |
| `notification-queue-recovery.e2e-spec.ts` | Valkey only                                 | Uses random per-test prefix `hiresense-ci-nq-<uuid>`, cleaned in `afterEach`                      |
| `realtime.e2e-spec.ts`                    | `HIRESENSE_REALTIME_TEST_VALKEY_URL`        | Loopback Valkey (e.g. `redis://127.0.0.1:6379/15`); kills pub/sub clients in connection-loss test |

For direct migration of a scratch E2E DB, inject `DATABASE_URL` directly and run `pnpm --filter @hiresense/api prisma:migrate` (bypassing root `run-scoped-env.mjs`).

## 2. AI Service Tests (`apps/ai/test/`)

- 13 `unittest` modules (`test_embeddings`, `test_embedding_real`, `test_inference_api`, `test_lifecycle`, `test_llm`, `test_logging`, `test_metrics`, `test_ocr`, `test_pdf_execution`, `test_pdf_tools`, `test_request_context`, `test_service_auth`, `test_v2_admission`).
- Ordinary tests patch `_create_provider` or settings and require no model download. `test_pdf_tools.py` skips its Vietnamese tone-mark test if the optional `data/seed/cv/` fixture is absent.
- `test_embedding_real.py` skips unless `AI_TEST_REAL_MODELS=1`. Latency/VRAM profiling: `pnpm --filter @hiresense/ai profile:embedding -- --repeats 3 --batch-items 8`.

## 3. Web Playwright Suites (`apps/web`)

System Chrome, 1 worker, ESM TypeScript only. Screenshot baselines are `-win32.png` (review diffs carefully before running `qa:desktop:update`). Raise `API_RATE_LIMIT_EXPENSIVE_MAX` in test envs to prevent login `429`s.

| Config                                | Target Dir / Specs                                                                                                                  | Servers & DB Impact                                                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playwright.config.ts` (`qa:desktop`) | `e2e/` (12 specs: desktop checkpoint, public discovery + visual, mobile responsive, i18n, job lifecycle, workspace ownership, etc.) | Starts/reuses `dev:api` (:4000), `dev:worker` (:4100), `dev:web` (:3000). **Seeds/mutates ambient DB** — use a disposable migrated DB only.              |
| `playwright.audience.config.ts`       | `e2e/audience-boundary.spec.ts`, `e2e/score-presentation.spec.ts`                                                                   | Mocked API routes against running web (`webServer: undefined`); no DB mutation.                                                                          |
| `playwright.notifications.config.ts`  | `e2e/recruitment-notifications.spec.ts`                                                                                             | Requires `HIRESENSE_NOTIFICATIONS_QA_CONFIG_FILE` (a QA `config.yml`, passed to the launcher via `--config`); starts isolated API (:4300) + web (:3300). |
| `playwright.stability.config.ts`      | `stability-e2e/` (5 specs)                                                                                                          | Starts mock upstream (:4400) + Next dev (:3001, `.next/stability`); no real API/DB.                                                                      |
| `playwright.realtime.config.ts`       | `realtime-e2e/`                                                                                                                     | Starts mock upstream (:4402) + Next dev (:3002, `.next/realtime`); no real API/DB/Valkey.                                                                |

- Targeted workspace ownership run: `pnpm --filter @hiresense/web qa:desktop e2e/workspace-ownership.spec.ts --workers=1`. If interrupted after fixture commit, recover via:
  ```bash
  node scripts/run-scoped-env.mjs ops -- pnpm --filter @hiresense/api exec ts-node --transpile-only prisma/qa-workspace-ownership.ts cleanup <absoluteManifestPath>
  ```

## 4. CI Workflows (`.github/workflows/`)

- **`ci.yml`** (`quality` job on `ubuntu-latest` with `postgres` + `valkey` service containers):
  `pnpm install --frozen-lockfile` → `pnpm prisma:generate` → `pnpm lint` → `pnpm typecheck` → `uv sync --frozen --extra cpu` → `pnpm test:node` → AI `unittest` → creates & migrates 3 disposable E2E DBs (`coreqa_ci`, `hiresense_authz_ci`, `hiresense_notifications_ci`) + `hiresense` → `pnpm --filter @hiresense/api test:e2e --runInBand` → workspace build (`types`, `api`, AI `compileall`, `web`) → `pnpm format:check`.
- **`security.yml`**:
  - `dependency-audit`: `ops:validate:image-pins`, `ops:validate:compose`, `security:audit:node`, `security:audit:ai`.
  - `image-scan`: Docker build + Trivy scan (`HIGH`/`CRITICAL`) for `api`, `web`, `ai-cpu`.
- **Not run in CI**: Playwright web E2E suites, AI real-model tests, CUDA image Trivy scan, `ops:validate:ai-accelerators`, `ops:validate:postgres-backup`.
