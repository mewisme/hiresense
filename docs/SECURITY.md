# HireSense Security Policy

## Automated checks

`pnpm security:audit` audits the complete pnpm workspace at `high` severity and the locked AI dependency graph. GitHub Actions also builds and scans the production API, web, and default CPU AI images with Trivy for fixed `HIGH` and `CRITICAL` OS/library vulnerabilities.

The security workflow runs for pull requests, pushes to `main`, a weekly schedule, and manual dispatch. Third-party actions are pinned to immutable commit SHAs and receive only `contents: read` permission.

## Dependency exceptions

Exceptions must be narrow, attributable to a specific advisory, and removed as soon as the supported dependency/runtime path provides a compatible fix.

### `GHSA-ggr8-5vv4-36mx` — `deepmerge-ts`

- Source: Prisma 7.10.0 pins `deepmerge-ts@7.1.5` in its local configuration loader.
- Exposure: HireSense does not pass request/user-controlled object graphs into Prisma configuration loading; the path operates on trusted deployment/source configuration.
- Fix constraint: the patched package starts at `deepmerge-ts@8`, while the supported Prisma release pins major 7 exactly.
- Handling: ignored by pnpm audit via `pnpm-workspace.yaml`; do not force the unsupported major override. Re-check whenever Prisma is upgraded.

### `PYSEC-2026-139` — PyTorch 2.10

- No fixed PyTorch release is currently declared by the advisory.
- Handling: `uv audit --ignore-until-fixed` keeps the exception valid only while no fix exists. Once the advisory gains a fixed release, the audit fails again and requires review.

### `GHSA-rrmf-rvhw-rf47` — PyTorch JIT

- Exposure: the HireSense AI service does not use `torch.jit.script`/TorchScript on request-controlled models or inputs.
- Fix constraint: the advisory is fixed in PyTorch 2.13, but the project CUDA deployment profile currently uses the official `cu128` channel, which does not provide PyTorch 2.13. Moving CUDA channels is a runtime/GPU compatibility change and must be validated separately.
- Handling: explicitly ignored by the AI audit until the CUDA runtime profile can move to a fixed supported PyTorch build. Re-check on every PyTorch/CUDA profile upgrade.

## Dependency overrides

`pnpm-workspace.yaml` contains targeted security overrides for transitive dependencies that have compatible patched releases within their current API line: Multer 2.3.0, mysql2 3.24.4, fast-uri 3.1.6, and patched js-yaml releases for their respective parent dependency lines.

Do not add a security override solely to make an audit green. Validate application tests, type checks, builds, Prisma commands, and affected tooling after any override change.

## Container image pinning

Production registry inputs are referenced as readable tags plus immutable manifest digests. The currently reviewed inputs are Node 24 Bookworm Slim, Python 3.14 Slim, uv 0.12.7, pgvector PostgreSQL 18 Trixie, and Valkey 9.1.2 Alpine.

`pnpm ops:validate:image-pins` fails if an external Dockerfile base image or the production PostgreSQL/Valkey image loses its SHA-256 digest. The security workflow runs this invariant before dependency/image scanning.

When refreshing an image, resolve the current manifest digest from the registry, update the readable tag and digest together, run the production Compose/image-pin validators, then rebuild and scan the affected production image. Never update a digest without reviewing the tag/version it now represents.

## Authentication and CORS configuration

The API uses bearer access/refresh JWTs backed by a server-side PostgreSQL session record. Refresh tokens are hashed at rest, rotated atomically on use, and rejected on replay after rotation. Access and refresh tokens use distinct signing secrets and distinct token types.

`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are required at startup, must be distinct, and must each contain at least 32 UTF-8 bytes. Example environment files intentionally leave them blank; generate deployment secrets rather than committing defaults. One cross-platform option is:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Production Compose also has no default PostgreSQL password. `pnpm ops:validate:compose` rejects reintroducing a source-level fallback password.

Cross-origin browser access is allowlisted through `CORS_ALLOWED_ORIGINS`. Development defaults to `http://localhost:3000`; production defaults to no cross-origin access unless explicit HTTP(S) origins are configured. Wildcards, credential-bearing URLs, and origins containing paths/query/fragment are rejected. Credentialed CORS is disabled because HireSense currently authenticates API requests with the `Authorization` header rather than auth cookies.

### Residual browser-token risk

The current web client stores both access and refresh tokens in `localStorage`. This avoids CSRF-style cookie credential forwarding, but a successful same-origin XSS could exfiltrate the long-lived refresh token. Treat the CORS/session/token review as incomplete until the browser auth design moves the refresh credential to an HttpOnly, Secure, appropriately SameSite-scoped cookie (or an equivalently strong design) while keeping refresh rotation/replay protection.

## AI data exposure audit

Raw CV and derived AI payloads are not included in routine request/worker logs. API HTTP logging serializes request ID, method, path, status, and duration only; configured redaction also covers `rawText` and `rawOutput`. FastAPI disables Uvicorn access logging and redacts `raw_text`, `raw_output`, and `resume_text` from structured event data. Worker logs use queue/job/run/request metadata rather than CV content.

Persisted embeddings are not exposed through a public NestJS route. PostgreSQL vector records remain internal repository data. The FastAPI embedding endpoint is an internal service primitive and the production Compose stack does not publish the AI service port to the host.

Current sensitive ADMIN mutations are account enable/disable and company suspend/reactivate. Both require explicit confirmation and a reason, and both persist the state change and its `AuditEvent` atomically in one transaction.
