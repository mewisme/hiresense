# HireSense

AI-assisted recruitment platform for candidate CVs and applications, recruiter company/job management, explainable hybrid CV–JD matching, grounded job recommendations, interviews, notifications, and recruiter analytics. AI outputs provide supporting evidence only, never automated hiring decisions.

## Tech Stack

- **Web (`apps/web`)**: Next.js 16 (App Router, React Compiler), React 19, Tailwind CSS 4, `next-intl` (`vi`/`en`), `nuqs`, `@hiresense/ui` (Base UI `base-nova`) + ReUI
- **API & Worker (`apps/api`)**: NestJS 11, Prisma 7, BullMQ on Valkey 9, Cloudflare R2 / local `SEED` storage, Resend email, Web Push (VAPID), optional WebSocket realtime invalidation
- **AI Service (`apps/ai`)**: FastAPI, Python 3.14 (`uv`), PyMuPDF, local Hugging Face LLM (`lm-format-enforcer`), local OCR (Vision VLM + Tesseract), Sentence Transformers (`BAAI/bge-m3`, CUDA 13.2 / CPU fallback)
- **Database**: PostgreSQL 18 + `pgvector` (HNSW)

## Quick Start

Prerequisites: **Node.js 24**, **pnpm 12.4.1**, **Docker**, **Python 3.14+**, and **uv 0.12.7**.

```bash
# 1. Configure environment (copy .env.example → .env or config.example.yml → config.yml)
#    Set distinct >=32-byte API_AUTH_JWT_ACCESS_SECRET and API_AUTH_JWT_REFRESH_SECRET.

# 2. Install workspace dependencies
pnpm install --frozen-lockfile

# 3. Start local PostgreSQL + Valkey
pnpm compose:dev

# 4. Generate Prisma client, apply migrations, and seed local dev data
pnpm prisma:generate
pnpm prisma:migrate
pnpm prisma:seed

# 5. Start web (:3000), api (:4000), worker (:4100), and ai (:8000)
pnpm dev
```

For CPU-only AI development, start AI with `pnpm dev:ai:cpu`. For containerized production deployment, see [docs/OPERATIONS.md](./docs/OPERATIONS.md).

## Documentation

All project documentation is centralized under [`docs/`](./docs/README.md):

- [Architecture](./docs/ARCHITECTURE.md) — system topology, monorepo layout, NestJS modules, queues, storage, notifications, realtime
- [Development Guide](./docs/DEVELOPMENT.md) — scoped environment (`config.yml` / `.env`), scripts, ports, seeding & demo accounts
- [Database](./docs/DATABASE.md) — PostgreSQL 18 + pgvector schema (60 models), 22 migrations, SQL-only invariants
- [API Reference](./docs/API.md) — NestJS `/api/*`, FastAPI `/v2/*`, and worker internal endpoints
- [AI System & Lifecycle](./docs/AI_SYSTEM.md) — backend-owned AI orchestration, FastAPI `/v2` local runtime, worker recovery, `ResumeProfile`, grounded recommendations
- [Scoring Formulas](./docs/SCORING_FORMULAS.md) — exact matching, resume-parsing, recommendation-ranking, and analytics formulas
- [Authorization](./docs/AUTHORIZATION.md) — RBAC hierarchy, company membership matrix, workspace and ownership rules
- [Security & Privacy](./docs/SECURITY_AND_PRIVACY.md) — cookies/CSRF, upload checks, PII projection, redaction, image pins, security CI
- [Frontend & UI](./docs/FRONTEND.md) — Next.js routes, `WorkspaceGate`, i18n, UI/ReUI, filters, score UX, PWA/Push
- [Operations](./docs/OPERATIONS.md) — Docker Compose (`prod`, `gpu`, `external-data`, `observability`), host prod, backup/restore, triage
- [Testing & QA](./docs/TESTING.md) — Jest unit/E2E, AI `unittest`, Web Playwright suites, and CI workflows

## License

See [LICENSE](./LICENSE).
