# Security & Privacy

## 1. Authentication, Sessions & CSRF

- **Passwords**: Hashed with `argon2id`.
- **JWT Secrets**: `API_AUTH_JWT_ACCESS_SECRET` and `API_AUTH_JWT_REFRESH_SECRET` are required, distinct, ≥32 UTF-8 bytes, and reject placeholder values.
- **Session Cookies**: Browser clients authenticate with `HttpOnly; SameSite=Lax` cookies (`hiresense.access` Path `/`, `hiresense.refresh` Path `/api/auth`; `Secure` in production) and `credentials: 'include'`. Default TTLs: access `15m`, refresh `30d` (prod) / `365d` (dev). Non-browser clients may use `Authorization: Bearer <token>`.
- **Session Validation & Rotation**: `JwtAuthGuard` verifies `AuthSession` by `sid`, `revokedAt === null`, `expiresAt > now`, and `user.status === 'ACTIVE'`. Refresh tokens are stored as SHA-256 hex, compared with `timingSafeEqual`, and rotated via optimistic compare-and-swap (`409 AUTH_REFRESH_CONFLICT` on concurrent race).
- **Email Verification**: Registration creates `PENDING_VERIFICATION` users with a 32-byte random SHA-256-hashed token (`API_EMAIL_VERIFICATION_TTL_HOURS=24`). Resend uses Valkey fail-closed limits in production (5m cooldown/email, 2/hr & 3/day per email, 5/hr per IP, 50/day global). Password reset and MFA are not implemented.
- **CORS & CSRF**: `API_CORS_ALLOWED_ORIGINS` is an explicit allowlist (`*` disallowed). Global `BrowserOriginGuard` rejects mutating requests with `sec-fetch-site: cross-site`, `origin: null`, unknown `Origin`, or missing `Origin` when session cookies are present.
- **Response Headers**:
  - API sets `Cache-Control: private, no-store` on authenticated and `/api/auth*` responses, plus `X-Content-Type-Options: nosniff` on file/preview/avatar responses (no `helmet` middleware in NestJS).
  - Next.js (`apps/web/next.config.ts`) enforces strict CSP (including `wss:` `connect-src` when `NEXT_PUBLIC_REALTIME_URL` is set), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `CDN-Cache-Control: no-store` on `/api/*`.
- **Service-to-Service Auth**: NestJS ↔ FastAPI uses `Authorization: Bearer <AI_SERVICE_API_KEY>` (constant-time `secrets.compare_digest`, required ≥32 UTF-8 bytes; the AI service fails closed without a key unless `AI_ALLOW_UNAUTHENTICATED=true`, a local-development opt-out that production ignores). FastAPI port `8000` is not published in production Compose.
- **Dev Endpoint Gate**: Any `NODE_ENV` other than `development`/`test` always disables `GET /api/auth/dev-accounts` and FastAPI `/docs`, `/redoc`, `/openapi.json`, regardless of `API_DISABLE_DEV_ENDPOINTS`; in development/test the flag `true` disables them. The production Compose default and the `# prod:` notes in `config.example.yml` are `true`. Demo-identity seeding is refused in production, on non-loopback hosts, on databases not named `hiresense_dev*`/`hiresense_test*`, and without `OPS_SEED_ALLOW_DEMO=YES`; existing demo accounts are never modified by seeding and must be reconciled/revoked by the owner through the admin process.

## 2. Upload Validation & Storage Safety

- **Resume PDFs**: Max `10 MiB`, `.pdf` extension, MIME `application/pdf` or `application/octet-stream`, `%PDF-` magic header. FastAPI PDF tools additionally enforce max `15 MiB`, `1..50` pages, non-encrypted, and pixel budgets (`25M` per image / `100M` per document). No antivirus scanner is integrated; downloads/previews enforce `nosniff` and `Content-Disposition`.
- **Avatars**: Max `10 MiB`, MIME + magic bytes verified (JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`). Served only via authenticated `GET /api/account/avatar` (`private, no-store`, `nosniff`); `?v=` is a browser cache-buster only.
- **Multipart admission**: resume create/version and avatar routes accept one file (`10 MiB`) plus, for resume create, one text field (`fieldSize` 1 KiB, field name 64 B); extra fields/parts are rejected before service or storage code. A declared `Content-Length` above `10 MiB + 64 KiB` is rejected with `413` before Multer. Chunked bodies carry no length, so ingress must enforce the `10 MiB + 64 KiB` wire-byte ceiling.
- **Web Push destinations**: one policy (`push-endpoint.util.ts`) for bind and send: HTTPS, port 443, no userinfo/fragment, exact allow-listed hosts or `*.notify.windows.com`. Bind accepts only canonical URLs (`endpoint === new URL(endpoint).href`). Stored rows (including legacy) are re-validated before any I/O; invalid destinations are permanently skipped (`PUSH_DESTINATION_INVALID`) and never logged.
- **Notification preferences at send time**: push/email deliveries re-resolve `job > company > global > true` preferences immediately before the provider call; disabled items are dropped and batch counts/targets are rendered from the survivors. Already-accepted provider calls cannot be recalled.
- **Storage Isolation**: `SeedStorageProvider` guards against path traversal and verifies SHA-256 + byte length; `R2StorageProvider` uses multipart uploads with compensating deletion on mismatch or DB rollback.

## 3. Candidate Privacy & AI Data Boundaries

- **Sensitive Data Scope**: CVs, extracted text, `ResumeProfile` JSON, evidence snippets, match runs, and embeddings are private. No public vector search exists; embeddings are never returned on public routes.
- **Soft Delete & Retention**: Resumes and jobs use soft deletion (no hard-delete account/company purge endpoint yet), so historical AI runs/artifacts are preserved for audit and application snapshot integrity.
- **`ResumeProfile` Field Projection (`profile-1`)**:
  - Stored as immutable JSON in bucket `resume-profiles` with SHA-256 verified on every read.
  - `sensitive` (labelled DOB, gender, marital status, nationality), `additional` entries with code `references`, `quality` (extraction path, warnings, dropped counts), and `source` (raw canonical text & unmapped spans) are **candidate-only** and stripped from recruiter views (recruiters receive generic `notices` such as `PARTIAL_EXTRACTION`).
  - Recruiters view only the pinned parse run + latest correction at/before `applied_at`, with `Cache-Control: private, no-store` and mandatory `CV_VIEWED` audit logging.
- **Fairness & Recommendation Privacy**:
  - Protected/identity attributes (`sensitive`) are excluded from matching and recommendations.
  - Candidates can opt out of recommendations via `recommendationsOptOut` on their profile. Recommendation runs store pinned sources/checkpoints in PostgreSQL for 15-minute reuse, but never track behavioral click/dismiss/save profiles and omit model/pipeline/private-unit diagnostics from candidate responses.
  - When remote AI providers (`BACKEND_AI_*`) are enabled, CV and job text leaves the host to the configured provider; backend HTTP clients never follow redirects and never log request/response bodies or API keys.
  - When the System One verifier (`BACKEND_SYSTEMONE_*`) is enabled, short resume excerpts and job requirement text are also sent to TypeSafe for support checks; see [AI_SYSTEM.md](./AI_SYSTEM.md) section 6. The key is stripped from the `ops` scope.
- **Log Redaction**: Structured logs (Pino in API/worker, JSON logger in AI) redact tokens, cookies, passwords, and AI payload fields (`rawText`, `rawOutput`, `raw_text`, `raw_output`, `resume_text`). Uvicorn access logging is disabled; AI exceptions log frame metadata only.

## 4. Admin Auditability

All sensitive `ADMIN` mutations require explicit confirmation + reason (3–500 chars where enforced) and commit atomically with an `audit_events` row carrying `requestId`:

- Account enable/disable (`ADMIN_USER_ENABLED` / `ADMIN_USER_DISABLED`, revokes active sessions on disable)
- Recruiter access request approval/rejection (`ADMIN_RECRUITER_REQUEST_APPROVED` / `REJECTED`)
- Company suspend/reactivate (`ADMIN_COMPANY_SUSPENDED` / `REACTIVATED`)
- Company ownership assignment/transfer (`ADMIN_COMPANY_OWNER_ASSIGNED` / `TRANSFERRED`)
- Job moderation (`ADMIN_JOB_SUSPENDED` / `CLOSED` / `REINSTATED`)
- Failed AI run retry (`ADMIN_AI_RUN_RETRIED`)

## 5. Supply Chain, Image Pins & Automated Audits

- **Dependency Audits**: `pnpm security:audit` runs `pnpm audit --audit-level high` (workspace) and `uv audit --directory apps/ai --locked` (Python).
- **Workspace Controls (`pnpm-workspace.yaml`)**:
  - `strictDepBuilds: true` with explicit `allowBuilds` allowlist (`@swc/core`, `@prisma/engines`, `argon2`, `esbuild`, `prisma`, `unrs-resolver`).
  - Active audit exception: `GHSA-ggr8-5vv4-36mx` (`deepmerge-ts` transitive under Prisma 7).
  - Security overrides pin patched transitive versions (`multer@2.5.0`, `mysql2@3.24.4`, `fast-uri@3.1.7`, `zod@4.6.6`, `js-yaml`, `sharp`, `undici`, etc.).
- **Container Base Image Pinning**: `apps/{api,web,ai}/Dockerfile` and `compose.yaml` (`postgres`, `valkey`) pin external images by `@sha256` digest (`compose.observability.yaml` pins `prom/prometheus` and `grafana/grafana` the same way and requires `GF_SECURITY_ADMIN_PASSWORD`) (Node 24 Bookworm Slim, Python 3.14 Slim, uv 0.12.7, pgvector PG 18 Trixie, Valkey 9.1.2 Alpine), validated by `pnpm ops:validate:image-pins`.
  - _Note_: Optional observability images are not part of the Trivy scan matrix.
- **CI Security Workflow (`.github/workflows/security.yml`)**: Runs on PR, push to `main`, weekly Monday schedule, and `workflow_dispatch` with `permissions: contents: read` and SHA-pinned Actions:
  1. `dependency-audit`: `ops:validate:image-pins`, `ops:validate:compose`, `security:audit:node`, `security:audit:ai`.
  2. `image-scan`: builds and scans `api`, `web`, and `ai-cpu` with Trivy (`HIGH`/`CRITICAL`, `ignore-unfixed: true`, `exit-code: 1`).
