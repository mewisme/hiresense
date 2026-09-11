# HireSense — Project Direction

Effective: **2026-09-12**

HireSense is now developed as a real software product, not as a graduation-project implementation.

This document is the durable direction for future implementation decisions.

## 1. Primary objective

Optimize for a maintainable, secure, reliable, useful recruitment product.

Prioritize:

1. correctness and data integrity;
2. security and privacy;
3. real candidate/recruiter value;
4. reliability and recoverability;
5. maintainability and clear ownership boundaries;
6. performance and cost based on measurements;
7. observability and operability;
8. scalability based on expected/observed usage;
9. developer experience;
10. UX consistency and accessibility.

Academic deliverables, thesis structure, research questions, week-based milestones, defense artifacts, and formal benchmark tables are no longer project goals unless they directly help validate or improve the product.

## 2. Historical V1

Phase I/V1 artifacts remain useful for:

- regression coverage;
- migration compatibility;
- understanding previous architectural decisions;
- preserving historical data semantics;
- comparing behavior when it is useful for engineering decisions.

Do not preserve V1 limitations merely for academic comparability. Product evolution may replace, deprecate, migrate, or supersede V1 behavior when there is a clear product/engineering reason and migration is handled safely.

## 3. Current architecture direction

```text
Next.js
  -> product UI

NestJS
  -> auth and authorization
  -> business/domain orchestration
  -> persistence and transactions
  -> product APIs

FastAPI
  -> document parsing
  -> model inference
  -> embeddings
  -> semantic/model-specific processing

PostgreSQL
  -> canonical durable state
  -> versioned derived AI data
  -> vectors/search metadata when operationally useful
```

Do not move recruitment authorization or canonical workflow state into FastAPI without a strong architectural reason.

## 4. AI/product direction

AI features must be practical, explainable, and operationally safe.

Important outputs should preserve enough model/config/input identity to support debugging, reprocessing, and safe upgrades.

Embedding/model runtime must be **configuration-driven** rather than hard-coded to one workstation or one model. Model code/revision, device, dtype, batch size, max input length, output dimension where supported, and normalization behavior should be explicit configuration/runtime metadata.

Current preferred multilingual embedding shortlist:

- `BAAI/bge-m3` — primary production candidate; 1024-dimensional dense embeddings, long-context support, multilingual, and commercially permissive licensing.
- `jinaai/jina-embeddings-v3` — optional candidate with task-specific adapters and Matryoshka dimensions up to 1024; use for a commercial/on-prem product only after license clearance or an appropriate commercial license.

Current AI development workstation reference profile:

- Intel Core i5-14600K (14 cores / 20 logical processors);
- 32 GB RAM;
- NVIDIA GeForce RTX 5060 Ti with approximately 16 GB VRAM according to NVIDIA telemetry.

Use this profile to choose practical local defaults and smoke-test resource usage, but never assume production has identical hardware. CPU fallback and lower-resource configuration must remain possible where practical.

Prefer evidence-grounded output. Separate source facts, extracted interpretation, semantic similarity, business scoring, and optional generated narrative.

AI remains decision support. Do not infer protected attributes or silently auto-hire/auto-reject candidates.

## 5. Infrastructure direction

Adopt pgvector, queues, caches, workers, model servers, search indexes, observability stacks, or other infrastructure when they solve a real measured product/runtime problem.

When an in-memory cache, coordination backend, rate-limit store, or queue backend is needed, **prefer Valkey over Redis** unless a required library/service has a concrete incompatibility. Keep usage behind application/library abstractions so RESP-compatible clients can be reused where appropriate.

Do not gate infrastructure on academic experiments, and do not introduce it only because it looks sophisticated.

For each addition, identify the problem, failure mode, expected load, operational cost, and recovery path.

Production deployment is **Docker-first and fully containerized**. The expected production runtime should package web, API, AI/model inference, workers, Valkey, PostgreSQL/pgvector, and any supporting service into containers. The host should provide Docker/container runtime, networking, persistent volumes/storage, secrets/configuration, and GPU access where required; production must not depend on manually installed Node.js, Python, model libraries, Valkey, or PostgreSQL on the host.

For GPU-enabled AI containers, support NVIDIA container/GPU passthrough explicitly and keep CPU-capable profiles where practical. Model weights/cache should use persistent mounted volumes so normal container replacement/restart does not redownload large models unnecessarily.

## 6. UI direction

`docs/WEB_UI_DESKTOP_CHECKPOINT.md` remains the canonical desktop presentation baseline.

All future UI must integrate with the current HireSense shell/design language and shared `@hiresense/ui` components.

When new/generated UI does not match the checkpoint, preserve useful behavior/data integration but refactor presentation back to the established layout. Extend Playwright coverage for stable new product flows. Do not update snapshots merely to hide regressions.

Mobile/tablet remains deferred until desktop product features are stable, unless product priority changes.

## 7. Implementation plan

The active implementation roadmap index is:

`plans/PROJECT_IMPLEMENTATION_PLAN.md`

Detailed phase/domain plans live under `plans/project/`. Agents should read the master index first, then load only the subplan(s) relevant to the active implementation slice.

The master index and its child plans are the canonical product implementation plan for all new work.

Future agents should start from current source and this roadmap, then reprioritize based on product value, blockers, security risk, operational needs, and technical dependencies.

## 8. Definition of done

A feature is done when its relevant product, engineering, security, UX, test, data-migration, and operational requirements are satisfied.

Do not implement features merely to satisfy an old academic checklist.
