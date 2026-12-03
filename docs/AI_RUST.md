# AI service in Rust (`apps/ai-rust`)

`apps/ai-rust` is a complete Rust rewrite of the local inference service in `apps/ai`. It serves the **same
`/v2` contract** (`packages/types/src/ai-inference.ts`), so the NestJS API and worker call it exactly like the
Python service: point `BACKEND_AI_BASE_URL` at it. `apps/ai` stays in the repository, unchanged; run one of the two
on a given port.

Only the NestJS API/worker call it, with `Authorization: Bearer <AI_SERVICE_API_KEY>`; the backend still owns every
prompt, schema, grounding and remote-provider call (`docs/AI_SYSTEM.md`).

## Configuration: the root `config.yml`

There is no `.env`. Configuration is the repository's `config.yml`, exactly as for every other process: the scoped
launcher (`scripts/run-scoped-env.mjs ai`) maps `config.yml` to the `AI_*` variables and hands the process only its
scope. Every `ai.*` key of the Python service (`ai.embedding.*`, `ai.llm.*`, `ai.ocr.*`, `serviceAuth.*`) is read
unchanged. Keys that exist only for `apps/ai-rust` (schema: `scripts/config-schema.mjs`, template:
`config.example.yml`):

| `config.yml` key        | Variable                 | Meaning                                                                             |
| ----------------------- | ------------------------ | ----------------------------------------------------------------------------------- |
| `ai.host` / `ai.port`   | `AI_HOST` / `AI_PORT`    | Listen address (default `127.0.0.1:8000`)                                           |
| `ai.logLevel`           | `AI_LOG_LEVEL`           | `DEBUG`, `INFO`, `WARNING`, `ERROR`. `DEBUG` also logs the cause of a model failure |
| `ai.modelCacheDir`      | `AI_MODEL_CACHE_DIR`     | Shared Hugging Face cache; relative paths resolve from `apps/ai-rust`               |
| `ai.pdfium.libraryPath` | `AI_PDFIUM_LIBRARY_PATH` | PDFium shared library, or its directory                                             |

The per-runtime `AI_{EMBEDDING,LLM,OCR}_MODEL_CACHE_DIR` still wins over `AI_MODEL_CACHE_DIR`, then `HF_HOME`, then
`.cache/huggingface`. The cache uses the standard hub layout, so snapshots downloaded by the Python service are reused
(`ai.modelCacheDir: ../ai/.cache/huggingface` in the template shares them). Only the files a runtime needs are
downloaded, never a whole repository.

## Commands

|                                         | Command                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------- |
| Download PDFium (once per checkout)     | `pnpm --filter @hiresense/ai-rust pdfium`                                  |
| Run (CUDA build, from `config.yml`)     | `pnpm dev:ai-rust` (fast profile) or `pnpm start:ai-rust` (release)        |
| CPU-only run                            | `pnpm --filter @hiresense/ai-rust rust:start:cpu`                          |
| Build                                   | `pnpm build:ai-rust` (`rust:build:cpu` without CUDA)                       |
| Tests (no GPU, no model download)       | `pnpm --filter @hiresense/ai-rust rust:test`                               |
| Lint + format                           | `pnpm --filter @hiresense/ai-rust rust:check`                              |
| Side-by-side benchmark and parity check | `node apps/ai-rust/scripts/benchmark.mjs <embeddings\|llm\|pdf\|ocr\|all>` |

`scripts/cargo.mjs` loads the MSVC environment on Windows, derives `CUDA_COMPUTE_CAP` from `nvidia-smi` and sets the
`/Zc:preprocessor` flag CUDA 13 needs, so `cargo` works from a plain shell. CUDA builds need the CUDA toolkit
(`nvcc`); there is no Python, `uv` or PyTorch anywhere.

## Docker and Compose

`apps/ai-rust/Dockerfile` has two targets with digest-pinned bases, PDFium pinned by tag and SHA-256, Tesseract `vie`/`eng` and a non-root user: `runner-cpu` (default) and `runner-cuda` (`nvidia/cuda` CUDA 13.0 runtime). `compose.example.yml` builds the `ai` service from `runner-cuda` (image `hiresense-ai-rust:cuda-local`, `gpus: all`); for a CPU-only host set the target to `runner-cpu`, the image to `hiresense-ai-rust:local` and remove `gpus` in your `compose.yml`. The Python service is no longer built by Compose; `apps/ai` remains for host development (`pnpm dev:ai`).

```sh
docker build -f apps/ai-rust/Dockerfile -t hiresense-ai-rust .
docker build -f apps/ai-rust/Dockerfile --target runner-cuda -t hiresense-ai-rust:cuda .
```

- CUDA kernels are compiled to PTX for `CUDA_COMPUTE_CAP` (`infra.ai.cudaComputeCap` in `config.yml`, default 80) and JIT-compiled by the driver on newer GPUs; set the exact architecture (for example 120) to skip the JIT.
- The CUDA image links `libcuda` and only starts under the NVIDIA container runtime.
- The container reads `AI_*` variables, listens on `0.0.0.0:8000` and caches models in `/models/huggingface` (the `ai_model_cache` volume). The default `ai.ocr.visionModel` in Compose is `PaddlePaddle/PaddleOCR-VL`.
- Healthcheck: `GET /ready?capabilities=pdf` through `curl` with the service key.

## Design

- **HTTP**: axum on tokio. Admission runs before any body is parsed: bearer check (constant time), declared and
  counted body caps (8 MB JSON, 15 MB + framing multipart), `x-request-id` on every answer, redacted JSON logs when
  `NODE_ENV=production`. Errors are `{"detail": …}` with the Python service's codes and statuses.
- **Admission and ownership**: the same bounded queues as Python (embeddings: one active + 2 waiting, 25 s budget;
  LLM: one active + one waiting; OCR: one document, no queue; PDF: one active + 2 waiting) and the same rule that
  only the owning task releases a slot, after its blocking work really ended. A client that disconnects asks the
  work to stop.
- **PDF**: PDFium, in a separate worker process (`hiresense-ai --pdf-worker`, length-prefixed frames over stdio). A
  crash or a hang on a hostile document cannot take the service down; a stuck operation is ended by killing the
  worker, and the next request starts a fresh one. PDFium line breaks are normalised to `\n`.
- **Embeddings**: an owned BERT/XLM-RoBERTa encoder on candle (fused QKV, half-precision mask, chunked attention
  with fixed score memory, token-budget batching, length-sorted batches). `auto` dtype is float16 on CUDA. The
  pooling and normalisation follow the repo's `modules.json`. A CUDA failure falls back to CPU float32, like Python.
- **LLM**: Qwen2 (Qwen2.5) on candle with KV cache, the repository's own chat template (minijinja), and the sampling
  semantics of Transformers `generate` (repetition penalty, temperature, top-k, top-p from `generation_config.json`).
  JSON-schema decoding uses **llguidance**: a token mask per step, and tokens the grammar forces (keys, punctuation)
  are fast-forwarded in one pass instead of one forward pass each. Objects that list `properties` are closed, as the
  previous decoder did. `qwen2.rs` is vendored from candle with two numerical fixes (rope table in f32; continuation
  mask dtype) because upstream corrupts long prompts in bf16 and rejects multi-token steps after the first.
- **OCR**: **PaddleOCR-VL** (`PaddlePaddle/PaddleOCR-VL`, Vietnamese included) as the primary provider and Tesseract
  (`vie+eng`, several pages in parallel) as fallback. A stop is never a provider failure: no fallback runs after it.

## Differences from `apps/ai` (identity-relevant)

| Area               | `apps/ai`                        | `apps/ai-rust`                                                                                                    |
| ------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Embedding provider | `sentence-transformers`, float32 | `candle`, float16 on CUDA (cosine ≥ 0.99996 against the Python vectors)                                           |
| Embedding models   | bge-m3, jina-embeddings-v3       | bge-m3 and any BERT/XLM-R repo; jina v3 needs custom remote code and is refused                                   |
| LLM decoder        | `lmfe-json-schema-prefix-v2`     | `llguidance-json-schema-v1`                                                                                       |
| LLM architectures  | any Transformers causal LM       | Qwen2 / Qwen2.5 (profile errors otherwise)                                                                        |
| OCR vision model   | `Qwen/Qwen2-VL-2B-Instruct`      | `PaddlePaddle/PaddleOCR-VL`; any other `ai.ocr.visionModel` fails to load and the runtime falls back to Tesseract |
| API docs           | `/docs`, `/openapi.json` in dev  | none                                                                                                              |
| `/v2/*` contract   | -                                | identical paths, bodies, codes and statuses                                                                       |

`configHash`, `revision`, `device` and `dtype` in every response describe what really ran, so switching services or
models creates a new pipeline identity in the backend; embeddings of different providers are not mixed silently.
Switching the embedding service therefore needs the same backfill as any model change.

## Verification

`cargo test` runs 111 tests: configuration, wire contract, admission/limits, runtimes with fake providers, the real
PDF worker process with PDFium (fixtures in `tests/fixtures`), the grammar mask against the cached Qwen tokenizer, and
regressions for the vendored model fixes. The benchmark script compares both services over HTTP on the same
workloads and checks parity (embedding cosine, identical token counts, identical PDF text and manifests).
