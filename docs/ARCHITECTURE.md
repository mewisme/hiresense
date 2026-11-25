# Architecture

HireSense is an AI-assisted recruitment platform for candidate CVs/applications, recruiter company/job management, explainable CV–JD matching, grounded job recommendations, interviews, notifications, and company analytics. AI outputs are supporting evidence only, never automated hiring decisions.

## Runtime Topology

```text
Browser (Next.js App Router, :3000)
  ├── Same-origin /api/* rewrite ──► NestJS API (:4000)
  ├── WebSocket /api/realtime/ws ──► NestJS Realtime Hub (:4000, opt-in)
  └── Service Worker (/sw.js)    ◄── Web Push (VAPID, opt-in)

NestJS API (:4000) & Dedicated Worker (:4100 health/metrics)
  ├── PostgreSQL 18 + pgvector (:5432)  ── canonical state, versioned runs, vectors
  ├── Valkey 9 (:6379)                  ── BullMQ queues, throttling, realtime pub/sub
  ├── Object Storage                    ── Cloudflare R2 (prod) or local SEED disk
  ├── Remote AI Providers (optional)    ── OpenAI-compatible, Anthropic, HTTP OCR
  ├── Resend (optional)                 ── transactional verification & notification emails
  └── FastAPI AI Service (:8000)        ── stateless local LLM, local OCR, PyMuPDF, local embeddings
```

### Ownership Boundaries

- **Web (`apps/web`)**: UI, server-side public data fetching, i18n (`vi` default, `en`), same-origin `/api/*` proxying via Next.js `beforeFiles` rewrites. Never touches PostgreSQL, Valkey, storage, or FastAPI directly.
- **API (`apps/api/src/main.ts`)**: Authorization, business rules, transactions, canonical persistence, realtime WebSocket gateway, and enqueueing async workloads.
- **Worker (`apps/api/src/worker.ts`)**: Executes BullMQ workloads (`ai-workloads` and `notifications-v1`), runs periodic PostgreSQL reconciliation, sweeps orphaned resume-profile objects, and exposes internal health/metrics on port `4100`.
- **AI Service (`apps/ai/app/main.py`)**: Stateless, business-agnostic FastAPI service for **local** model inference (`/v2/inference/*`), PyMuPDF PDF/OCR tools (`/v2/tools/*`), and local embeddings (`/v2/embeddings*`). All recruitment prompts, schemas, rule/dictionary extraction, grounding, matching, recommendations, and remote API provider calls (`BACKEND_AI_*`) live in NestJS (`apps/api`).
- **PostgreSQL + pgvector**: Single source of truth for application state, immutable versions, AI runs, and persisted 1024-d embeddings.
- **Valkey**: Recoverable delivery and coordination layer (BullMQ queues, rate-limit counters, realtime pub/sub and one-use tickets). Never canonical storage.

## Monorepo Layout

```text
apps/
├── web/                  # Next.js 16 (App Router), React 19, Tailwind CSS 4, next-intl, nuqs
├── api/                  # NestJS 11 API + standalone BullMQ worker + Prisma 7
└── ai/                   # FastAPI + Python 3.14 (uv) local inference, PDF/OCR tools, embeddings
packages/
├── types/                # Shared TypeScript HTTP/domain contracts (@hiresense/types)
├── ui/                   # Base UI + shadcn (base-nova) + Tailwind v4 primitives (@hiresense/ui)
├── tsconfig/             # Shared TypeScript configs (base, nestjs, nextjs, react-library)
└── eslint-config/        # Shared ESLint 9 flat configs (base, nest, next)
scripts/                  # Scoped env launcher, config.yml schema, compose/pin/backup validators
deploy/                   # Prometheus scrape/alert rules and Grafana provisioning/dashboard
```

## NestJS Backend Layering (`apps/api`)

```text
Controller (transport, DTO validation, response mapping)
  └──► Service (authorization checks, business logic, $transaction boundaries)
         ├──► Repository (Prisma queries accepting PrismaService | Prisma.TransactionClient)
         ├──► Infrastructure (StorageService, AsyncJobQueueService, AiInferenceService, EmailService, RealtimePublisher)
         └──► Cross-module domain services (CompanyAccessService, AuditService, NotificationPublisher)
```

### Modules (`apps/api/src/`)

- **Infrastructure (`src/infrastructure/`)**: `database` (`PrismaService` with `@prisma/adapter-pg`), `storage` (`StorageService`, `SeedStorageProvider`, `R2StorageProvider`), `queue` (`AsyncJobQueueService`, `NotificationQueueService`), `ai` (`AiInferenceService`, `AiClientService`, remote OpenAI-compatible/Anthropic/HTTP-OCR providers), `embeddings` (`EmbeddingPersistenceService`, `EmbeddingRepository`), `email` (`EmailService` via Resend; React Email templates/renderer, see [EMAILS.md](./EMAILS.md)), `metrics` (`MetricsService` Prometheus registry), `realtime` (`RealtimeGatewayModule`, `RealtimeCoreModule`, `RealtimeController`, `RealtimeHub`, `ValkeyRealtimeBus`).
- **Domain modules (`src/modules/`, 22 total)**: `account`, `admin`, `ai-run-recovery`, `analytics`, `applications`, `audit`, `auth`, `candidates`, `companies`, `files`, `interviews`, `jobs`, `locations`, `matching`, `notifications`, `recommendations`, `recruiters`, `resume-parsing`, `resume-profiles`, `resumes`, `skills`, `users`.
- **Worker (`src/worker/`)**: `WorkerModule`, `AiJobProcessor`, `QueueReconcilerService`, `QueueMetricsService`, `NotificationProcessor`, `WorkerHealthServer`.

### Architectural Invariants

1. **IDs and serialization**: Internal PKs/FKs are PostgreSQL `BIGINT`; public APIs expose 12-char `publicId` strings (`generate_public_id()`). There is no global `BigInt` JSON serializer — mappers explicitly convert `bigint` and Prisma `Decimal` values.
2. **Versioned immutable snapshots**: Published `JobVersion` rows are immutable. Applications pin `jobVersionId`, `resumeVersionId`, and `resumeParseRunId` so later edits or reparses never silently rewrite submitted application snapshots.
3. **Append-first AI runs**: Parse, job-intelligence, matching, and recommendation runs follow `PENDING → PROCESSING → SUCCEEDED | FAILED`. Workers fence execution with a UUID `claimToken` and periodic `heartbeatAt`. Current pointers advance only on compatible success.
4. **Separated file metadata and bytes**: `FileObject` rows record `storageProvider` (`R2` or `SEED`), bucket, key, MIME, size, and SHA-256. `StorageService.put` writes to `BACKEND_STORAGE_PROVIDER`; `get`/`delete`/`exists` route by the stored `reference.provider`. Upload and swap failures perform compensating object deletion.
5. **Transactional outbox notifications**: `NotificationPublisher.recordEvent` persists `NotificationEvent` (deduped by `eventKey`) and in-app `Notification` rows inside the caller's DB transaction. External email (Resend) and Web Push (VAPID) deliver asynchronously via BullMQ queue `notifications-v1` with PostgreSQL-driven retries.
6. **Best-effort realtime invalidation**: Optional WebSocket gateway (`/api/realtime/ws`, off by default via `BACKEND_REALTIME_ENABLED=false`) publishes public-ID invalidation hints over Valkey pub/sub `<BACKEND_QUEUE_PREFIX>:realtime:v1`; clients always refetch authorized REST endpoints and retain polling fallback.
7. **Non-admin UX boundary**: Candidate and recruiter projections expose results, evidence, gaps, and user-readable progress only — never pipeline codes, model identities, revisions, config hashes, or raw diagnostics.

## Shared Contracts (`packages/types/src/`)

| File                 | Contracts                                                                     |
| -------------------- | ----------------------------------------------------------------------------- |
| `auth.ts`            | `AppWorkspace` (`candidate`, `recruiter`, `admin`)                            |
| `ai.ts`              | Application match breakdown, component/skill statuses, model identity, errors |
| `ai-runtime.ts`      | Resume/job intelligence, embeddings, and semantic match contracts             |
| `ai-inference.ts`    | Backend ↔ FastAPI `/v2` generation, token-count, limits, PDF/OCR contracts    |
| `resume-profile.ts`  | Canonical `ResumeProfile` (`profile-1`), corrections, candidate/recruiter DTO |
| `recommendations.ts` | Grounded recommendation runs, axes, citations, provisional/assessed items     |
| `applications.ts`    | Pagination, application summaries, resume-analysis state, ranking warnings    |
| `notifications.ts`   | 11 event types, preferences, push config/bindings/payloads, admin operations  |
| `realtime.ts`        | WebSocket v1 protocol frames, topics, tickets, and email-verification watch   |
