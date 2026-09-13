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
