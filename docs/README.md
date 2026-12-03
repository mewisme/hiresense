# HireSense Documentation

Authoritative technical documentation aligned with the current codebase. When documentation and source code disagree, source code is canonical; update the affected document in the same change.

## Index

| Document                                             | Scope                                                                                                                |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](./ARCHITECTURE.md)                 | System topology, monorepo layout, NestJS modules, BullMQ worker, storage, notifications, and realtime                |
| [DEVELOPMENT.md](./DEVELOPMENT.md)                   | Prerequisites, scoped environment (`config.yml`), local dev/build commands, and database seeding                     |
| [DATABASE.md](./DATABASE.md)                         | PostgreSQL 18 + pgvector schema (62 models), 34 migrations, SQL-only invariants, and migration/reset rules           |
| [API.md](./API.md)                                   | HTTP API surface for NestJS (`/api/*`) and FastAPI (`/v2/*`), auth/CSRF/rate-limit rules, and error format           |
| [AI_SYSTEM.md](./AI_SYSTEM.md)                       | Backend-owned AI orchestration, FastAPI `/v2` local runtime, worker recovery, ResumeProfile, recommendations         |
| [AI_RUST.md](./AI_RUST.md)                           | Rust rewrite of the local AI service (`apps/ai-rust`): `config.yml` keys, commands, design, differences              |
| [SCORING_FORMULAS.md](./SCORING_FORMULAS.md)         | Exact matching, resume-parsing, recommendation-ranking, and recruiter-analytics formulas with source locations       |
| [AUTHORIZATION.md](./AUTHORIZATION.md)               | RBAC hierarchy, company membership matrix, workspace contracts, company ownership admin, and regression scope        |
| [SECURITY_AND_PRIVACY.md](./SECURITY_AND_PRIVACY.md) | Sessions/cookies/CSRF, upload validation, CV/profile PII projection, log redaction, image pins, and audits           |
| [FRONTEND.md](./FRONTEND.md)                         | Next.js 16 routes, `WorkspaceGate`, API client/proxy, i18n (`vi`/`en`), UI/ReUI, filters, score UX, PWA/push         |
| [OPERATIONS.md](./OPERATIONS.md)                     | Docker Compose (`compose.example.yml`: `dev`, `prod`, `web`, `observability`), host prod, backup/restore, and triage |
| [EMAILS.md](./EMAILS.md)                             | React Email design system, theme generation, templates, renderer contract, previews, QA, and client limits           |
| [TESTING.md](./TESTING.md)                           | API Jest unit/E2E suites, AI `unittest`, Web Playwright configs/suites, script tests, and CI workflows               |

## Related Repository Files

- [`README.md`](../README.md) — Repository overview and quick start.
- [`AGENTS.md`](../AGENTS.md) — Coding-agent conventions and workflow guardrails.
- [`apps/web/AGENTS.md`](../apps/web/AGENTS.md) — Next.js 16 framework-specific agent notes.
