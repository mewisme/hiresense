# AI System & Lifecycle

HireSense splits AI into **backend-owned domain orchestration** in NestJS (`apps/api`) and a **stateless local inference & PDF/OCR runtime** in FastAPI (`apps/ai`). PostgreSQL is the canonical store for all run state, pipeline identities, and derived outputs.

## 1. Architecture & Ownership Split

- **NestJS API & Worker (`apps/api`)** own all prompts, Zod domain schemas, dictionary/rule extractors, verbatim source grounding, matching, recommendation policy, persistence, and remote provider calls (`BACKEND_AI_*`):
  - `AiInferenceService` routes `llm`, `ocr`, and `embedding` across `auto | local | openai-compatible | anthropic` (Anthropic disallowed for embeddings) plus `HttpOcrProvider`, with per-capability cooldown (`30s` default), LLM single-slot limiting, and optional local fallback to FastAPI.
  - Remote credentials (`BACKEND_AI_API_KEY`, `BACKEND_AI_{LLM,OCR,EMBEDDING}_API_KEY`) exist only in `api` and `worker` scopes. HTTP clients never follow redirects and never log bodies or keys.
  - Former `AI_API_*` and `AI_{LLM,OCR,EMBEDDING}_API_*` env names are removed (no aliases).
- **FastAPI AI Service (`apps/ai`)** exposes only local `/v2/inference/*`, `/v2/tools/*`, and `/v2/embeddings*` (see [API.md](./API.md)):
  - Per-app `AiServices` container (`app/application.py`), process-wide `threading.Lock` serializing Transformers model loads, and `OwnedTasks` so disconnects cooperatively cancel worker threads (`threading.Event`) and shutdown drains in-flight work before releasing models.
  - **Local LLM (`app/llm/`)**: Hugging Face Transformers (`Qwen/Qwen2.5-1.5B-Instruct` / `3B-Instruct`, CUDA `bfloat16`/`float16` → CPU `float32` fallback), constrained JSON decoding via `lm-format-enforcer==0.11.3` (`lmfe-json-schema-prefix-v2`), 1 active + 1 FIFO waiter (`503 LLM_BUSY`), fail-closed `422` above `AI_LLM_MAX_OUTPUT_TOKENS` (`8192`) / `AI_LLM_MAX_REQUEST_TIMEOUT_SECONDS` (`300s`) or invalid schema (`256 KB` / `5000` nodes / depth `48`).
  - **PDF Tools (`app/pdf/`)**: Single spawned `ProcessPoolExecutor(max_workers=1)` wrapping `pymupdf==1.28.2` (AGPL-3.0 / Artifex commercial license notice). Upload gate: `%PDF-` header, max `15 MiB`, `1..50` pages, non-encrypted. Pixel budgets: `AI_OCR_MAX_IMAGE_PIXELS=25_000_000`, `AI_OCR_MAX_DOCUMENT_PIXELS=100_000_000`.
  - **Local OCR (`app/ocr/`)**: `AI_OCR_MODE=auto` (Vision VLM `Qwen/Qwen2-VL-2B-Instruct` primary + Tesseract `vie+eng` fallback; `vision_first` is not an accepted alias), non-waiting single slot (`503 OCR_BUSY`). With `AI_OCR_EAGER_LOAD=false`, untouched OCR reports ready; concurrent callers during lazy init receive `503 OCR_RUNTIME_LOADING` (retried by worker); init failure is terminal until restart.
  - **Local Embeddings (`app/embeddings/`)**: `BAAI/bge-m3` primary (rev `e1f456861c4ba62db1cf7fc31093d04e66b5040f`, dim `1024`, max length `8192`, MIT). `jinaai/jina-embeddings-v3` (CC-BY-NC-4.0) requires `AI_EMBEDDING_ALLOW_RESTRICTED_LICENSE=true` and `trust_remote_code=true`. Defaults to CUDA with automatic atomic CPU fallback (resolved device/dtype recorded before `configHash`). CUDA extra pins `torch==2.13.0` + `torchvision==0.28.0` on CUDA 13.2; never mix CPU torch with CUDA torchvision.

## 2. Pipeline Versioning, Immutability & Cutovers

`AiPipelineVersion` (`ai_pipeline_versions`) anchors pipeline code, semantic version, and config. Model-backed outputs additionally record `{ provider, model, revision, dimension, dtype, configHash }` (non-secret canonical SHA-256).

### Active Pipelines

| Domain                              | Active Code                   | Semantic Version                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------- | ----------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resume parsing                      | `resume-parser-v4.2`          | `4.2.0`                                     | Backend TS orchestration (`processingEngine: backend-ts-v1`); the remote LLM reads the uploaded PDF (`resumeInputFormat: pdf`, prompt `resume-api-document-v5`) and quotes are grounded against extracted text whitespace-tolerantly (`pdf-whitespace-v1`); local LLM keeps the text prompt. The same extraction call also returns `suggestedName` (`resumeNamingVersion: cv-title-v1`), a short profession label stored on `resumes.suggested_name` after the run succeeds; custom names (`resumes.name_is_custom`) always win. `ResumeProfile` (`profile-1`) |
| Job intelligence                    | `job-intelligence-v2.0`       | `2.0.0`                                     | Backend TS orchestration (`processingEngine: backend-ts-v1`), `sourceHash` + `dictionaryHash` staleness guard                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Hybrid matching (canonical current) | `matching-hybrid-v3`          | `3.0.0`                                     | Excludes `NOT_REQUIRED` from overall (`hybrid-weighted-components-v3`); only active hybrid runs promote `currentMatchRunId`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Baseline matching                   | `matching-baseline-v1`        | `1.0.0`                                     | Deterministic exact skill / experience / education sub-pipeline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Semantic skill matching             | `matching-semantic-v1.1`      | `1.1.0`                                     | Cosine similarity on `BAAI/bge-m3` (`0.7` / `0.6` thresholds)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Recommendations                     | `grounded-recommendations-v1` | prompt `recommendation-pair-v8`, schema `1` | Policy/prompt/schema + resolved model profiles snapshotted on run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Invariants

- **Append-first & immutable**: Completed runs are never mutated in place. New semantics require a new pipeline/formula version row; historical rows stay readable.
- **Cutover fencing**: Nonterminal runs queued under superseded identities fail explicitly as `PARSER_PIPELINE_SUPERSEDED` or `RECOMMENDATION_PIPELINE_SUPERSEDED` (non-retryable) rather than running new code under old provenance.
- **Current pointer**: Moves only after a compatible run succeeds and `(createdAt, id)` is not older than the existing current run. Failed/cancelled replacements never clear an existing current result.
- **Canonical match ID**: `application-match-v2:<applicationId>:<jobVersionId>:<resumeParseRunId>:<pipelineVersionId>`.
- **Normalized error categories**: `INVALID_INPUT`, `INVALID_RESPONSE`, `TIMEOUT`, `UNAVAILABLE`, `INTERNAL`. Inference identities live in internal `rawOutput.inference` only — never exposed in non-admin UI.

## 3. Worker Execution, Fencing & Recovery

Queue `ai-workloads` (`AsyncJobQueueService` / `AiJobProcessor`, prefix `BACKEND_QUEUE_PREFIX='hiresense'`, `WORKER_QUEUE_CONCURRENCY=2`, `maxAttempts=4`, exponential backoff `2000ms`, `jobId = <name>__<runId>`) processes 4 job types:

- `resume-parse-v1` (on success, best-effort enqueues `applicationMatching.enqueueForParsedResume(runId)`)
- `job-intelligence-v1`
- `application-matching-v1`
- `candidate-job-recommendation-v1`

Execution safeguards:

- **Claim & heartbeat**: Runs transition `PENDING → PROCESSING → SUCCEEDED | FAILED`. Workers acquire a UUID `claimToken` and refresh `heartbeatAt` (`min(10s, floor(staleRunAfterMs / 3))`, default `BACKEND_AI_STALE_RUN_AFTER_MS=300000`). Final writes lock the row and verify `claimToken`, preventing stale workers from publishing.
- **Unrecoverable errors**: `QueuedWorkloadError` with `retryable: false` becomes BullMQ `UnrecoverableError` (terminal `FAILED`).
- **Reconciliation (`QueueReconcilerService`, `WORKER_QUEUE_RECONCILE_INTERVAL_MS=30000ms`)**: Resets stale `PROCESSING` runs to `PENDING`, enqueues missing/unpinned `matching-hybrid-v3` runs (batches of `200`), enqueues unparsed resume versions, re-enqueues `PENDING` rows, and schedules bounded retries for transient `FAILED` runs via `ai_run_recoveries` (`maxAttempts=5`, backoff `60s * 5^attempts` up to `2h`).

## 4. Resume Parsing & `ResumeProfile` Storage

`ResumeDocumentProcessor` extracts PDF text (native via FastAPI `/v2/tools/pdf/extract-native`, falling back to OCR when needed), runs TypeScript rule/dictionary extraction (`apps/api/src/modules/resume-parsing/extraction/`), and optionally invokes LLM extraction with verbatim source-span grounding and canonical skill catalog filtering (aliases never override active canonical skill names; negated skill mentions rejected). The remote API path fans one CV out into concurrent parts (`structure`, `experiences`, `profileCore`, `profileExtra`, `listedSkills`, and one `skills` call per 200 shortlisted catalog skills), validates each against its own schema, merges them into the `ApiResumeDocumentSchema` shape and grounds the merged document, so latency is the slowest part rather than the sum (about 35 s instead of 2–3 min for a 2-page CV; output tokens dominate latency, reasoning tokens are negligible). Section bodies are never re-emitted by the model: it only labels sections by their exact first line (`starts_with`). Concurrency per process is `BACKEND_AI_LLM_API_CONCURRENCY` (default 8; excess calls queue, then fail with `LLM_BUSY`). The local path keeps one bounded-section generation. While a run is `PROCESSING`, `resume_parse_runs.progress_stage/progress_percent` (`READING` → `ANALYZING` → `SAVING`) expose product-level progress to candidate and recruiter UIs.

- **Relational matching index**: `resume_skills`, `resume_experiences`, `resume_educations` feed matching directly.
- **`ResumeProfile` (`schemaVersion: 'profile-1'`)**: Full JSON CV document stored as an immutable object in bucket `resume-profiles` (not inside PostgreSQL):
  - Base profile: `profiles/<parseRunId>/<uuid>.json` (max `8 MiB`), pointer row in `resume_parse_profiles` (`sha256`, `size_bytes`, composite FK `(parse_run_id, resume_version_id)`).
  - Candidate corrections: `corrections/<profileId>/<uuid>.json` (max `256 KiB`), append-only `resume_profile_corrections` serialized by `SELECT ... FOR UPDATE` (`seq = max + 1`). Allowed keys: `personal`, `sensitive`, `summary`, `projects`, `certifications`, `languages`, `additional` (`experiences`, `educations`, `skills`, `derived`, `sections`, `quality`, `source` cannot be overridden).
  - Reads verify SHA-256 before JSON parsing. Storage failure is non-fatal to parsing (`PROFILE_NOT_STORED` warning). Worker sweeper deletes unreferenced `resume-profiles` objects older than `1h`.
  - Applications pin `applications.resume_parse_run_id` at apply time (or on first match if null). Recruiters view the pinned parse run + latest correction at/before `applied_at`, stripped of `sensitive`, `additional.references`, `quality`, and `source`.

## 5. Grounded Candidate Job Recommendations

Separate from application matching (`grounded-recommendations-v1`, prompt `recommendation-pair-v8`, schema `1`, engine `backend-ts-v1`, no aggregate percentage or `minScore`):

1. **Retrieval (`RETRIEVING`)**: Embeds `recommendation:resume-context:v2` (source-validated occupational role/work/project/skill units, falling back to ordered text) and eligible published jobs `recommendation:job-context:v2` (`RECOMMENDATION_CONTEXT`, 1024-d), selecting `SHORTLIST_SIZE = 50` distinct neighbors by exact cosine similarity over the frozen eligible corpus manifest.
2. **Assessment (`ASSESSING`)**: Evaluates candidate–job pairs with strict verbatim citations on both `RESUME` and `JOB` sides (verified after equal-length PII masking), checkpointing each validated pair in PostgreSQL.
3. **Publication (`COMPLETE`)**: Until success, the semantic shortlist stays `PROVISIONAL`. On success, publication switches atomically to `DIRECT_RELEVANCE` and `ADJACENT_RELEVANCE` only (`LOW_RELEVANCE` and `INSUFFICIENT_EVIDENCE` never backfill).
4. **Reuse & eligibility**: Active identical requests deduplicate; completed assessed runs reuse for `15m` (`CACHE_MS = 900_000`) only when resolved model identities, source/context hashes, corpus, and policy match. Live job eligibility is revalidated on reads (`GET /runs/:runId/items` never enqueues work).

### Offline / Live Real-PDF Evaluation

```bash
pnpm qa:recommendations:real --mode both --cv-dir .local/cv --output .local/qa/grounded-recommendations
```

- Runs under `ops` scope (`OPS_DATABASE_POOL_MAX`, default `4`); rejects fake embedding/LLM providers; never seeds, resets, or mutates jobs.
- Uses `OPS_RECOMMENDATION_QA_EMAIL` / `OPS_RECOMMENDATION_QA_PASSWORD` (or dev accounts in non-prod). Stops with exit `2` (`RECOMMENDATION_REVIEW_REQUIRED`) when human source-reviewed contrast labels are required in `.local/qa/.../labels.json`. Keep all QA artifacts under ignored `.local/qa/`.
